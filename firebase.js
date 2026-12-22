/**
 * ==========================================================================
 * firebase.js - محرك الاتصال بـ Firebase، الترحيل السحابي التلقائي، والمزامنة الحية
 * دار المُهتدية النسائية — جامع الهدى
 * ==========================================================================
 */

let dbFirestore = null;
let firebaseAuth = null;
let isFirebaseOnline = false;
let isSyncInitialized = false;

// تحصين ضد حقن HTML/جافاسكريبت (XSS): يُستخدم عند إدراج أي نص مصدره المستخدم
// (اسم، ملاحظة، رقم جوال...) داخل innerHTML، خصوصاً النصوص القادمة من نماذج
// عامة لا تتطلب تسجيل دخول (مثل استمارة طلب الالتحاق) حيث يمكن لأي زائر كتابة
// أي نص فيها - بدون هذا التحصين قد يُنفَّذ كودٌ ضار داخل متصفح المديرة نفسها
window.escapeHtml = function (value) {
  if (value === null || value === undefined) return "";
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
};

// صورة الحساب: تُعرض فقط إن كانت صورة يصنعها البرنامج نفسه (data:image/...)، وإلا لا شيء
window.safeImageDataUrl = function (value) {
  const v = String(value || "");
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : "";
};


// الطالبة لها حلقة أساسية (circleId) وقد تكون لها حلقات إضافية (extraCircleIds) دون
// أن تخرج من حلقتها الأساسية. من ليست لها حلقات إضافية يعمل بالضبط كما كان سابقاً.
window.studentInCircle = function (student, circleId) {
  if (!student || !circleId) return false;
  return (
    student.circleId === circleId ||
    (Array.isArray(student.extraCircleIds) &&
      student.extraCircleIds.includes(circleId))
  );
};

// المراحل (المرحليات) من الأولى إلى الخامسة عشرة بالترتيب، تُستخدم في كل القوائم المنسدلة
// والتقارير. الكتابة بدون همزة (المرحلية الاولى) لتطابق السجلات المحفوظة سابقاً.
window.MARHALIYA_NAMES = [
  "المرحلية الاولى",
  "المرحلية الثانية",
  "المرحلية الثالثة",
  "المرحلية الرابعة",
  "المرحلية الخامسة",
  "المرحلية السادسة",
  "المرحلية السابعة",
  "المرحلية الثامنة",
  "المرحلية التاسعة",
  "المرحلية العاشرة",
  "المرحلية الحادية عشرة",
  "المرحلية الثانية عشرة",
  "المرحلية الثالثة عشرة",
  "المرحلية الرابعة عشرة",
  "المرحلية الخامسة عشرة",
];

window.normalizeMarhaliya = function (text) {
  return String(text || "")
    .replace(/[أإآ]/g, "ا")
    .replace(/\s+/g, " ")
    .trim();
};

// ترتيب المرحلية (0 = الأولى ... 14 = الخامسة عشرة)؛ أي قيمة غير معروفة تأتي في النهاية
window.marhaliyaOrder = function (text) {
  const key = normalizeMarhaliya(text);
  const idx = window.MARHALIYA_NAMES.findIndex(
    (n) => normalizeMarhaliya(n) === key,
  );
  return idx < 0 ? 999 : idx;
};

window.sameMarhaliya = function (a, b) {
  return normalizeMarhaliya(a) === normalizeMarhaliya(b);
};

// خيارات <option> للقائمة المنسدلة. firstOption = {value, label}. وإن كانت القيمة
// المحفوظة غير موجودة في القائمة (سجل قديم مكتوب يدوياً) تُضاف كخيار حتى لا تضيع.
window.buildMarhaliyaOptionsHtml = function (selected, firstOption) {
  const esc = (v) =>
    String(v)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  const sel = String(selected || "");
  const known = window.MARHALIYA_NAMES.some((n) => sameMarhaliya(n, sel));
  let html = firstOption
    ? `<option value="${esc(firstOption.value)}">${esc(firstOption.label)}</option>`
    : "";
  window.MARHALIYA_NAMES.forEach((n) => {
    html += `<option value="${esc(n)}"${sameMarhaliya(n, sel) ? " selected" : ""}>${esc(n)}</option>`;
  });
  if (sel && !known) {
    html += `<option value="${esc(sel)}" selected>${esc(sel)}</option>`;
  }
  return html;
};

window.studentInAnyCircle = function (student, circleIds) {
  return (circleIds || []).some((id) => studentInCircle(student, id));
};

// ==========================================================================
// التاريخ الهجري (أم القرى) لكل البرنامج: العرض والإدخال فقط بالهجري، أما الحفظ في قاعدة
// البيانات فيبقى بالميلادي (YYYY-MM-DD) كما هو تماماً، فلا يتغير شيء في البيانات.
// الصيغة: 1448/04/22هـ. إن كان المتصفح لا يدعم تقويم أم القرى يبقى العرض ميلادياً كالسابق.
// ==========================================================================
const HIJRI_PARTS_FMT = (() => {
  try {
    return new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", {
      year: "numeric",
      month: "numeric",
      day: "numeric",
      timeZone: "UTC",
    });
  } catch (e) {
    return null;
  }
})();
const hijriPartsCache = new Map();

// تاريخ ميلادي (YYYY-MM-DD) ← {y, m, d} هجري
function hijriPartsFromGregorianStr(gStr) {
  if (!HIJRI_PARTS_FMT) return null;
  if (hijriPartsCache.has(gStr)) return hijriPartsCache.get(gStr);
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(gStr || ""));
  if (!m) return null;
  let result = null;
  try {
    const parts = HIJRI_PARTS_FMT.formatToParts(
      new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12)),
    );
    const get = (t) => parseInt(parts.find((p) => p.type === t)?.value, 10);
    const y = get("year");
    const mo = get("month");
    const d = get("day");
    if (y && mo && d) result = { y, m: mo, d };
  } catch (e) {}
  hijriPartsCache.set(gStr, result);
  return result;
}

window.HIJRI_SUPPORTED = (() => {
  const p = hijriPartsFromGregorianStr("2026-10-11");
  return !!(p && p.y >= 1440 && p.y <= 1500);
})();

function gregorianStrFromUTCms(ms) {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

// تاريخ هجري ← ميلادي (YYYY-MM-DD)، أو null إن لم يكن اليوم موجوداً (مثل 30 في شهر 29 يوماً)
window.hijriToGregorianStr = function (hy, hm, hd) {
  if (!window.HIJRI_SUPPORTED || !hy || !hm || !hd) return null;
  const epoch = Date.UTC(622, 6, 16, 12);
  const approxDays = Math.round(
    (hy - 1) * 354.36667 + (hm - 1) * 29.5306 + (hd - 1),
  );
  for (let delta = 0; delta <= 20; delta++) {
    for (const sign of delta === 0 ? [0] : [1, -1]) {
      const g = gregorianStrFromUTCms(
        epoch + (approxDays + sign * delta) * 86400000,
      );
      const p = hijriPartsFromGregorianStr(g);
      if (p && p.y === hy && p.m === hm && p.d === hd) return g;
    }
  }
  return null;
};

window.hijriMonthLength = function (hy, hm) {
  return window.hijriToGregorianStr(hy, hm, 30) ? 30 : 29;
};

window.HIJRI_MONTH_NAMES = [
  "محرم",
  "صفر",
  "ربيع الأول",
  "ربيع الآخر",
  "جمادى الأولى",
  "جمادى الآخرة",
  "رجب",
  "شعبان",
  "رمضان",
  "شوال",
  "ذو القعدة",
  "ذو الحجة",
];

function localGregorianStr(dateObj) {
  return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, "0")}-${String(dateObj.getDate()).padStart(2, "0")}`;
}

// عرض أي تاريخ بالهجري: يقبل "YYYY-MM-DD" أو وقتاً بالملي ثانية أو Date. أي نص غير تاريخ
// يُرجع كما هو. withTime: يضيف الساعة لوقت الملي ثانية/Date
window.formatHijriDate = function (value, opts) {
  if (value === undefined || value === null || value === "") return "";
  let gStr = null;
  let dateObj = null;
  if (value instanceof Date) dateObj = value;
  else if (typeof value === "number") dateObj = new Date(value);
  else if (/^\d{4}-\d{2}-\d{2}/.test(String(value)))
    gStr = String(value).slice(0, 10);
  else return String(value);
  if (dateObj) {
    if (isNaN(dateObj.getTime())) return "";
    gStr = localGregorianStr(dateObj);
  }
  const p = hijriPartsFromGregorianStr(gStr);
  let out = p
    ? `${p.y}/${String(p.m).padStart(2, "0")}/${String(p.d).padStart(2, "0")}هـ`
    : gStr;
  if (opts && opts.withTime && dateObj) {
    out += ` ${String(dateObj.getHours()).padStart(2, "0")}:${String(dateObj.getMinutes()).padStart(2, "0")}`;
  }
  return out;
};

// تحويل أي تاريخ ميلادي مكتوب داخل نص (مثل "2026/10/03 (٠٢:١٢ م)" لآخر دخول) إلى هجري
window.formatHijriInText = function (text) {
  if (text === undefined || text === null) return "";
  return String(text).replace(
    /\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/g,
    (whole, y, m, d) =>
      formatHijriDate(
        `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      ),
  );
};

// تاريخ اليوم الهجري لأسماء الملفات المنزّلة (بدون "/" غير المسموحة في الأسماء)
window.hijriFileStamp = function () {
  const p = hijriPartsFromGregorianStr(localGregorianStr(new Date()));
  return p
    ? `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`
    : localGregorianStr(new Date());
};
// الإعدادات الافتراضية
const SAFE_DEFAULT_SETTINGS = window.DEFAULT_SETTINGS || {
  orgName: "دار المُهتدية النسائية",
  subTitle: "جامع الهدى",
  directorName: "المديرة",
  logoNew: "report_logo_left.png",
  logoOld: "",
  logoLogin: "report_logo_left.png",
  headerFontSize: "13px",
  location: "",
};

const SAFE_ROLES = window.ROLES || {
  ADMIN: "admin",
  TEACHER: "teacher",
  STUDENT: "student",
  SCREEN: "screen",
};

const STORAGE_KEY =
  typeof LOCAL_STORAGE_KEY !== "undefined"
    ? LOCAL_STORAGE_KEY
    : window.LOCAL_STORAGE_KEY || "HALAQAT_MUHTADIA_WOMEN_DB_V1";

// كائن تخزين البيانات العام المحمي
window.appStore = window.appStore || {
  users: [],
  students: [],
  teachers: [],
  circles: [],
  attendance: [],
  teacherAttendance: [],
  tasmeea: [],
  tasmeeaKashf: [],
  tests: [],
  notifications: [],
  messages: [],
  screenOrder: [],
  circlesOrder: [],
  trophyStudentId: null,
  trophyStudentIds: [],
  firstPlaceByWeek: {},
  settings: { ...SAFE_DEFAULT_SETTINGS },
  logs: [],
  teacherLogs: [],
  financeRevenues: [],
  financeExpenses: [],
  payroll: [],
};

// مفتاح جلسة خاص ببرنامج النساء. برنامج النساء وبرنامج الرجال على نفس النطاق فيتشاركان
// تخزين الجهاز، وكانا يحفظان الجلسة بنفس الاسم، فمن دخل أحدهما يدخل الآخر بنفس الصلاحية
const SESSION_USER_KEY = "HALAQA3_SESSION_USER";
const SESSION_TIME_KEY = "HALAQA3_SESSION_TIME";
const LEGACY_SESSION_USER_KEY = "HALAQAT_SESSION_USER";
const LEGACY_SESSION_TIME_KEY = "HALAQAT_SESSION_TIME";
// مفاتيح لا يكتبها إلا برنامج الرجال: وجود أحدها يعني أن برنامج الرجال فُتح على هذا الجهاز
const OTHER_APP_DB_KEY = "HALAQAT_ALHUDA_DB_V1";
const OTHER_APP_MARKER_KEYS = [
  OTHER_APP_DB_KEY,
  "HALAQAT_DATA_STORAGE_V1",
  "HALAQAT_SYNC_STATE_V1",
  "HALAQAT_LAST_CLOUD_SYNC_AT",
  "HALAQAT_PENDING_WRITES_V1",
  "HALAQA2_SESSION_USER",
];

// مدى انطباق الجلسة على بيانات برنامج: 0 لا تنطبق، 1 نفس الرقم، +1 نفس الاسم، +1 نفس الرقم السري
function scoreSessionAgainstStore(user, store) {
  if (!user || !store) return 0;
  const ids = [user.id, user.userId, user.teacherId]
    .filter(Boolean)
    .map(String);
  if (!ids.length) return 0;
  let best = 0;
  ["users", "teachers", "students"].forEach((col) => {
    (Array.isArray(store[col]) ? store[col] : []).forEach((r) => {
      if (!r || !r.id || !ids.includes(String(r.id))) return;
      let s = 1;
      if (user.name && r.name && String(user.name).trim() === String(r.name).trim())
        s++;
      if (user.pass && r.pass && String(user.pass) === String(r.pass)) s++;
      if (s > best) best = s;
    });
  });
  return best;
}

// نقل الجلسة القديمة (الاسم المشترك) إلى اسم برنامج النساء مرة واحدة، بشرط أن تكون فعلاً
// جلسة هذا البرنامج، فلا تخرج أي مستخدمة من حسابها ولا يدخل حساب من برنامج الرجال إلى هنا
function migrateLegacySession() {
  try {
    if (localStorage.getItem(SESSION_USER_KEY)) return;
    const raw = localStorage.getItem(LEGACY_SESSION_USER_KEY);
    if (!raw) return;
    const user = JSON.parse(raw);
    if (!user || typeof user !== "object") return;
    const otherAppUsedHere = OTHER_APP_MARKER_KEYS.some(
      (k) => localStorage.getItem(k) !== null,
    );
    let adopt = !otherAppUsedHere; // البرنامج الآخر لم يُفتح هنا: الجلسة لنا حتماً
    if (!adopt) {
      let ownStore = null;
      let otherStore = null;
      try {
        ownStore = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      } catch (e) {}
      try {
        otherStore = JSON.parse(localStorage.getItem(OTHER_APP_DB_KEY) || "null");
      } catch (e) {}
      const mine = scoreSessionAgainstStore(user, ownStore || window.appStore);
      const theirs = scoreSessionAgainstStore(user, otherStore);
      adopt = mine > 0 && mine > theirs;
    }
    if (!adopt) return; // جلسة برنامج الرجال: تبقى له، ولا تُستعمل هنا
    localStorage.setItem(SESSION_USER_KEY, raw);
    const t = localStorage.getItem(LEGACY_SESSION_TIME_KEY);
    if (t) localStorage.setItem(SESSION_TIME_KEY, t);
    localStorage.removeItem(LEGACY_SESSION_USER_KEY);
    localStorage.removeItem(LEGACY_SESSION_TIME_KEY);
  } catch (e) {}
}

// تهيئة Firebase والاتصال بـ Firestore
async function initFirebaseApp() {
  try {
    const config =
      typeof FIREBASE_CONFIG !== "undefined"
        ? FIREBASE_CONFIG
        : window.FIREBASE_CONFIG;

    if (typeof firebase !== "undefined" && config) {
      if (!firebase.apps.length) {
        firebase.initializeApp(config);
      }
      dbFirestore = firebase.firestore();
      firebaseAuth = firebase.auth();
      isFirebaseOnline = true;
      console.log("✅ تم الاتصال بقاعدة بيانات دار المُهتدية النسائية بنجاح");

      // تفعيل التخزين المحلي الدائم (Persistence): يقلل قراءات Firestore
      // بشكل كبير عند إعادة فتح نفس الجهاز/المتصفح، لأن البيانات تُقرأ
      // من ذاكرة الجهاز أولاً بدل طلبها من الخادم في كل مرة. يجب استدعاؤها
      // هنا قبل أي عملية Firestore أخرى. آمنة تماماً: لو فشل التفعيل لأي
      // سبب (متصفح قديم، وضع تصفح خفي، إلخ) يستمر التطبيق بعمله الطبيعي
      // عبر الشبكة كالمعتاد دون أي كسر أو تأثير على أي ميزة.
      try {
        await dbFirestore.enablePersistence({ synchronizeTabs: true });
        console.log("✅ تم تفعيل التخزين المحلي الدائم بنجاح.");
      } catch (persistErr) {
        console.warn(
          "⚠️ تعذر تفعيل التخزين المحلي الدائم (سيعمل التطبيق بشكل طبيعي عبر الشبكة):",
          persistErr && persistErr.code ? persistErr.code : persistErr,
        );
      }
    } else {
      console.warn("⚠️ مكتبات Firebase غير محملة. تم استخدام التخزين المحلي.");
      isFirebaseOnline = false;
    }
  } catch (error) {
    console.warn(
      "⚠️ حدث خطأ في الاتصال بـ Firebase، سيتم العمل بالوضع المحلي:",
      error,
    );
    isFirebaseOnline = false;
  }

  loadInitialData();
}

// هوية المنصة (تختارها المديرة من الإعدادات). الافتراضي لبرنامج النساء «إسلامي راقٍ» بدرجات
// البنفسجي، و classic = الهوية البنفسجية السابقة. تُحفظ في مستند مستقل (meta/appTheme) وتصل
// لكل الأجهزة المفتوحة فوراً. مفتاح الجهاز خاص بالنساء (البرنامجان على نفس النطاق)
const APP_THEMES = [
  "classic",
  "islamic",
  "modern",
  "heritage",
  "night",
  "sky",
  "olive",
  "burgundy",
];
const DEFAULT_APP_THEME = "islamic";
const APP_THEME_STORAGE_KEY = "HALAQA3_APP_THEME";
window.DEFAULT_APP_THEME = DEFAULT_APP_THEME;
window.savedAppTheme = DEFAULT_APP_THEME;

window.applyAppTheme = function (theme, persist = true) {
  const t = APP_THEMES.includes(theme) ? theme : DEFAULT_APP_THEME;
  // «مظهري»: هوية المستخدم الشخصية تُعرض على جهازه بدل هوية المنصة (إلا أثناء معاينة المدير
  // لهوية المنصة في الإعدادات). هوية المنصة المحفوظة نفسها لا تتغير
  let shown = t;
  if (!window.previewAppThemeValue && typeof window.getMyLookShownTheme === "function") {
    const mine = window.getMyLookShownTheme();
    if (mine && APP_THEMES.includes(mine)) shown = mine;
  }
  if (shown === "classic") {
    document.documentElement.removeAttribute("data-app-theme");
  } else {
    document.documentElement.setAttribute("data-app-theme", shown);
  }
  if (persist) {
    window.savedAppTheme = t;
    try {
      localStorage.setItem(APP_THEME_STORAGE_KEY, t);
    } catch (e) {}
  }
  return t;
};

try {
  const cachedTheme = localStorage.getItem(APP_THEME_STORAGE_KEY);
  if (APP_THEMES.includes(cachedTheme)) window.savedAppTheme = cachedTheme;
} catch (e) {}

function watchAppTheme() {
  if (!dbFirestore) return;
  try {
    dbFirestore
      .collection("meta")
      .doc("appTheme")
      .onSnapshot(
        (doc) => {
          const theme =
            doc.exists && doc.data() ? doc.data().theme : DEFAULT_APP_THEME;
          window.previewAppThemeValue = null;
          applyAppTheme(theme);
          if (typeof renderThemePicker === "function") renderThemePicker();
        },
        (error) => {
          console.warn("تنبيه أثناء قراءة هوية المنصة:", error);
        },
      );
  } catch (err) {
    console.warn("خطأ في تفعيل متابعة هوية المنصة:", err);
  }
}

function isScreenAccount() {
  return window.currentUser && window.currentUser.role === SAFE_ROLES.SCREEN;
}

// تحميل البيانات وربط المزامنة الفورية وترحيل البيانات للسحابة مرة واحدة فقط
function loadInitialData() {
  const localData = localStorage.getItem(STORAGE_KEY);
  localStoreLoaded = true;
  if (localData) {
    try {
      const parsedData = JSON.parse(localData);
      window.appStore = Object.assign(window.appStore, parsedData);
    } catch (e) {
      console.error("خطأ في قراءة LocalStorage:", e);
      seedProductionAdminOnly();
    }
  } else {
    seedProductionAdminOnly();
  }

  // ضمان سلامة المصفوفات
  ensureArraysIntegrity();
  ensureDefaultAccounts();
  migrateAllPasswordsRoleBased();
  saveLocalStore();

  // تفعيل المزامنة اللحظية الخفيفة
  if (isFirebaseOnline && dbFirestore) {
    setupRealtimeCloudSync();
    watchForAppUpdates();
    watchAppTheme();

    // الترحيل الجماعي القديم (رفع كل بيانات الجهاز إلى السحابة) أُوقف نهائياً: تم مرة واحدة قديماً،
    // وإبقاؤه خطر، لأنه إن لم يجد علامة الاكتمال في القاعدة يكتب نسخة الجهاز القديمة (ومنها الحساب
    // الافتراضي برقم 1234) فوق بيانات السحابة. لا تُرفع البيانات الآن إلا بالحفظ العادي لكل سجل
  }
}

// تحقق مركزي (قراءة واحدة فقط) من حالة الترحيل قبل تنفيذه، لمنع تكراره
// من كل جهاز/متصفح جديد. لا يُغيّر أي سلوك آخر في التطبيق.
async function checkAndRunCloudMigration(migrationDoneKey) {
  console.log("🔍 [DIAG] بدء فحص حالة الترحيل مركزياً من Firestore...");
  try {
    const statusDoc = await dbFirestore
      .collection("meta")
      .doc("migrationStatus")
      .get();

    console.log(
      "🔍 [DIAG] نتيجة فحص meta/migrationStatus:",
      statusDoc.exists ? statusDoc.data() : "المستند غير موجود",
    );

    if (statusDoc.exists && statusDoc.data().migrated === true) {
      // تم الترحيل مسبقاً من جهاز آخر، فقط سجّل ذلك محلياً وتجاهل التكرار
      console.log("🔍 [DIAG] الترحيل تم مسبقاً، لن يُعاد تنفيذه.");
      localStorage.setItem(migrationDoneKey, "true");
      return;
    }

    console.warn(
      "🔍 [DIAG] لم يتم الترحيل مسبقاً حسب Firestore — سيبدأ الترحيل الكامل الآن...",
    );
    await autoMigrateLocalDataToCloud();

    await dbFirestore
      .collection("meta")
      .doc("migrationStatus")
      .set({ migrated: true, migratedAt: Date.now() }, { merge: true });

    console.log(
      "🔍 [DIAG] تم تسجيل اكتمال الترحيل مركزياً في meta/migrationStatus.",
    );

    localStorage.setItem(migrationDoneKey, "true");
  } catch (e) {
    console.error(
      "🔍 [DIAG] ⚠️ فشل فحص/تنفيذ الترحيل — الكود:",
      e.code,
      "| الرسالة:",
      e.message,
    );
  }
}

function ensureArraysIntegrity() {
  const keys = [
    "users",
    "students",
    "teachers",
    "circles",
    "attendance",
    "teacherAttendance",
    "tasmeea",
    "tasmeeaKashf",
    "tests",
    "notifications",
    "messages",
    "screenOrder",
    "logs",
    "teacherLogs",
    "financeRevenues",
    "financeExpenses",
    "payroll",
  ];
  keys.forEach((k) => {
    if (!Array.isArray(window.appStore[k])) window.appStore[k] = [];
  });
}

// إنشاء الحسابات الافتراضية: حسابان محليان في هذا الجهاز فقط (_localSeed) لأول تشغيل للبرنامج.
// لا يُدخَل بهما ولا يُرفعان للسحابة ما دام في قاعدة البيانات حساب مديرة أو شاشة حقيقي
// (يُتحقق من ذلك من الخادم نفسه عند الدخول - راجعي verifyPrivilegedLogin)
function ensureDefaultAccounts() {
  let adminUser = window.appStore.users.find(
    (u) =>
      (u.username === "123456" || u.username === "admin") &&
      u.role === SAFE_ROLES.ADMIN,
  );

  if (!adminUser) {
    window.appStore.users.push({
      id: "u_admin_main",
      name: "المديرة",
      role: SAFE_ROLES.ADMIN,
      username: "123456",
      pass: "1234",
      phone: "",
      status: "active",
      createdAt: Date.now(),
      _localSeed: true,
    });
  } else {
    adminUser.name = "المديرة";
  }

  const hasScreen = window.appStore.users.some(
    (u) => u.username === "121212" && u.role === SAFE_ROLES.SCREEN,
  );

  if (!hasScreen) {
    window.appStore.users.push({
      id: "u_screen_fixed",
      name: "نجمات التميز",
      role: SAFE_ROLES.SCREEN,
      username: "121212",
      pass: "1234",
      phone: "",
      status: "active",
      createdAt: Date.now(),
      _localSeed: true,
    });
  }
}

// دالة توحيد الرقم السري محلياً دون إغراق السحابة بعمليات كتابة
function migrateAllPasswordsRoleBased() {
  if (Array.isArray(window.appStore.users)) {
    window.appStore.users.forEach((user) => {
      if (user.role === SAFE_ROLES.STUDENT || user.role === "student") {
        // يُعبّأ الرقم الافتراضي فقط إن كان مفقوداً (سابقاً كان يُستبدل أي رقم خاص وضعته المديرة)
        if (!user.pass || user.pass === "") user.pass = "1111";
      } else if (user.role === SAFE_ROLES.TEACHER || user.role === "teacher") {
        if (!user.pass || user.pass === "") user.pass = "1234";
      }
    });
  }

  if (Array.isArray(window.appStore.students)) {
    window.appStore.students.forEach((stu) => {
      let userRec = (window.appStore.users || []).find((u) => u.id === stu.id);
      if (!userRec) {
        // حساب قديم بمعرّف آخر واسم مستخدمه رقم الهوية: تُنقل كلمة مروره بدل 1111 (كان الطالب
        // يفقد كلمة مروره التي غيّرها لأن الدخول صار يقارن بالحساب الجديد)
        const legacyNat = String(stu.nationalId || "").trim();
        const legacyRec = legacyNat
          ? (window.appStore.users || []).find(
              (u) =>
                u &&
                !u._localSeed &&
                (u.role === "student" || u.role === SAFE_ROLES.STUDENT) &&
                String(u.username || "").trim() === legacyNat &&
                u.pass,
            )
          : null;
        userRec = {
          id: stu.id,
          name: stu.name,
          phone: stu.phone || stu.parentPhone,
          role: "student",
          username: stu.nationalId || stu.phone || stu.id,
          pass: (legacyRec && String(legacyRec.pass)) || "1111",
          status: stu.status || "active",
          createdAt: stu.createdAt || Date.now(),
        };
        window.appStore.users.push(userRec);
      }
    });
  }
}

// حفظ الحالة في التخزين المحلي. لا يُحفظ شيء قبل أن تُقرأ نسخة الجهاز أولاً في loadInitialData:
// عند فتح البرنامج بجلسة محفوظة كان الدخول التلقائي يحفظ بيانات فارغة فوق نسخة الجهاز قبل قراءتها
let localStoreLoaded = false;
function saveLocalStore() {
  if (!localStoreLoaded) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(window.appStore));
  } catch (e) {
    console.error("فشل حفظ البيانات في LocalStorage:", e);
  }
}

// تهيئة البيانات النظيفة
function seedProductionAdminOnly() {
  const baseTime = Date.now();
  window.appStore = {
    users: [
      {
        id: "u_admin_main",
        name: "المديرة",
        role: SAFE_ROLES.ADMIN,
        username: "123456",
        pass: "1234",
        phone: "",
        status: "active",
        createdAt: baseTime,
        _localSeed: true,
      },
      {
        id: "u_screen_fixed",
        name: "نجمات التميز",
        role: SAFE_ROLES.SCREEN,
        username: "121212",
        pass: "1234",
        phone: "",
        status: "active",
        createdAt: baseTime,
        _localSeed: true,
      },
    ],
    teachers: [],
    circles: [],
    students: [],
    attendance: [],
    teacherAttendance: [],
    tasmeea: [],
    tests: [],
    notifications: [],
    messages: [],
    screenOrder: [],
    circlesOrder: [],
    trophyStudentId: null,
    trophyStudentIds: [],
    settings: { ...SAFE_DEFAULT_SETTINGS },
    logs: [
      {
        id: "log_" + baseTime,
        userName: "المديرة",
        action: "تهيئة النظام وتدشين الحسابات لدار المُهتدية النسائية",
        timestamp: new Date().toLocaleDateString("ar-SA"),
        createdAt: baseTime,
      },
    ],
    teacherLogs: [],
    financeRevenues: [],
    financeExpenses: [],
    payroll: [],
  };
  saveLocalStore();
}

// ترحيل البيانات إلى السحابة بحزم مجمعة (Batch) لتقليل عمليات الكتابة
window.autoMigrateLocalDataToCloud = async function () {
  if (!dbFirestore) return;
  console.warn(
    "🔍 [DIAG] ⚠️⚠️ autoMigrateLocalDataToCloud بدأت التنفيذ الآن — سيتم كتابة كل البيانات المحلية على السحابة!",
  );
  dbFirestore
    .collection("meta")
    .doc("lastWriteDebug")
    .set(
      {
        collectionName: "(( ترحيل جماعي كامل autoMigrateLocalDataToCloud ))",
        docId: "-",
        isDelete: false,
        userAgent: navigator.userAgent,
        currentUser:
          (window.currentUser && window.currentUser.name) || "غير مسجل دخول",
        at: Date.now(),
        atReadable: new Date().toLocaleString("ar-SA"),
      },
      { merge: true },
    )
    .catch(() => {});

  const collectionsToSync = [
    "users",
    "students",
    "teachers",
    "circles",
    "attendance",
    "teacherAttendance",
    "tasmeea",
    "tests",
    "notifications",
    "teacherLogs",
    "financeRevenues",
    "financeExpenses",
    "payroll",
  ];

  try {
    for (const colName of collectionsToSync) {
      const localItems = window.appStore[colName] || [];
      if (localItems.length > 0) {
        // استخدام Batch للكتابة الجماعية لتوفير الحصة
        const batch = dbFirestore.batch();
        let count = 0;

        for (const item of localItems) {
          if (item && item.id) {
            const docRef = dbFirestore.collection(colName).doc(String(item.id));
            batch.set(docRef, item, { merge: true });
            count++;
          }
        }
        if (count > 0) {
          await batch.commit();
        }
      }
    }

    if (window.appStore.settings) {
      await dbFirestore
        .collection("settings")
        .doc("main_settings")
        .set(window.appStore.settings, { merge: true });
    }

    console.log("☁️ تم رفع البيانات إلى السحابة بنجاح دون استهلاك إضافي.");
  } catch (err) {
    console.error("خطأ أثناء ترحيل البيانات السحابية:", err);
  }
};

// ==========================================================================
// التحديث التلقائي عند رفع نسخة جديدة (مثل برنامج الرجال): الجهاز يتحقق من ملف version.json في
// الموقع نفسه (بلا أي قراءة من قاعدة البيانات) كل 5 دقائق وعند الرجوع للبرنامج، وإذا وجد نسخة أحدث
// يحدّث نفسه مرة واحدة في لحظة آمنة: ليس أثناء الكتابة أو مع نافذة مفتوحة، وبعد وصول أي حفظ معلّق.
// شاشة العرض مستثناة. ولا يتكرر التحديث لنفس الإصدار أكثر من مرتين وبينهما 30 دقيقة على الأقل
// (حتى لا يدخل الجهاز في تحديث بلا نهاية إن بقي الموقع يقدّم النسخة القديمة من ذاكرته المؤقتة).
// سابقاً: أي رقم مختلف يُكتب في مستند meta/appVersion كان يُعيد تحميل كل الأجهزة فوراً، وأي خطأ
// فيه (والقاعدة مفتوحة للكتابة) كان يُدخلها في إعادة تحميل لا تتوقف.
// عند رفع نسخة جديدة: يُغيَّر الرقم في 3 أماكن معاً: هنا، وفي version.json، وفي ?v= في index.html
// ==========================================================================
const APP_BUILD_VERSION = "2026-12-22-05";
window.APP_BUILD_VERSION = APP_BUILD_VERSION;

// مقارنة رقمين بصيغة السنة-الشهر-اليوم-الرقم: موجب إن كان الأول أحدث
function compareAppVersions(a, b) {
  const pa = String(a || "").split("-").map((x) => parseInt(x, 10) || 0);
  const pb = String(b || "").split("-").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

// مفتاح مستقل عن برنامج الرجال (البرنامجان على نفس النطاق في المتصفح)
const RELOADED_FOR_KEY = "HALAQA3_RELOADED_FOR_VERSION";
let updateRetryTimer = null;

function userIsTyping() {
  const el = document.activeElement;
  return !!(
    el &&
    ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) &&
    !el.disabled
  );
}

async function applyAppUpdateSafely(version) {
  if (!version || compareAppVersions(version, APP_BUILD_VERSION) <= 0) return;
  if (window.currentUser && window.currentUser.role === SAFE_ROLES.SCREEN)
    return;
  let lastTry = null;
  try {
    lastTry = JSON.parse(localStorage.getItem(RELOADED_FOR_KEY) || "null");
  } catch (e) {}
  if (lastTry && lastTry.v === version) {
    if ((lastTry.count || 1) >= 2) return;
    if (Date.now() - (lastTry.at || 0) < 30 * 60 * 1000) return;
  }
  clearTimeout(updateRetryTimer);
  // لحظة غير آمنة (تكتب الآن أو نافذة مفتوحة): المحاولة بعد قليل
  if (userIsTyping() || document.querySelector(".modal-overlay.active")) {
    updateRetryTimer = setTimeout(() => applyAppUpdateSafely(version), 20000);
    return;
  }
  // انتظار وصول أي حفظ لم يصل للخادم بعد (حد أقصى 15 ثانية)، ولا تحديث ما دام هناك ما لم يُرفع
  if (dbFirestore && typeof dbFirestore.waitForPendingWrites === "function") {
    const flushed = await Promise.race([
      dbFirestore.waitForPendingWrites().then(
        () => true,
        () => false,
      ),
      new Promise((r) => setTimeout(() => r(false), 15000)),
    ]);
    if (!flushed) {
      updateRetryTimer = setTimeout(() => applyAppUpdateSafely(version), 60000);
      return;
    }
  }
  if (userIsTyping() || document.querySelector(".modal-overlay.active")) {
    updateRetryTimer = setTimeout(() => applyAppUpdateSafely(version), 20000);
    return;
  }
  try {
    localStorage.setItem(
      RELOADED_FOR_KEY,
      JSON.stringify({
        v: version,
        at: Date.now(),
        count: lastTry && lastTry.v === version ? (lastTry.count || 1) + 1 : 1,
      }),
    );
  } catch (e) {}
  try {
    const note = document.createElement("div");
    note.textContent = "يتم تحديث البرنامج إلى النسخة الجديدة...";
    note.style.cssText =
      "position:fixed; top:12px; left:50%; transform:translateX(-50%); z-index:9500; background:#5b3a7a; color:#fff; padding:8px 16px; border-radius:20px; font-weight:800; box-shadow:0 2px 10px rgba(0,0,0,0.2);";
    document.body.appendChild(note);
  } catch (e) {}
  setTimeout(() => window.location.reload(), 1200);
}

let lastVersionCheckAt = 0;
async function checkVersionFile() {
  lastVersionCheckAt = Date.now();
  try {
    const res = await fetch(`version.json?nc=${Date.now()}`, {
      cache: "no-store",
    });
    if (!res.ok) return;
    const info = await res.json();
    if (info && info.version) applyAppUpdateSafely(String(info.version));
  } catch (e) {}
}

setTimeout(checkVersionFile, 20000);
setInterval(checkVersionFile, 5 * 60 * 1000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") checkVersionFile();
});

// مستند meta/appVersion: تكتبه المديرة بزر "تحديث كل الأجهزة" لتتحدّث الأجهزة المفتوحة على النسخ
// القديمة. هذه النسخة لا تصدّق الرقم المكتوب فيه، بل تعدّه تنبيهاً فقط فتفحص ملف version.json في
// الموقع، ولا تتحدّث إلا إن كان الموقع يقدّم نسخة أحدث فعلاً (وبالشروط الآمنة أعلاه)
let metaVersionCheckTimer = null;

// بطاقة المديرة "تحديث كل الأجهزة": تظهر فقط حين لم تُنشر النسخة الحالية لكل الأجهزة بعد، وتختفي
// بعد الضغط عليها (أو إن كانت منشورة أصلاً) حتى تُرفع نسخة جديدة. null = لم يُعرف بعد (مخفية)
let publishedAppVersion = null;
function updatePublishCardVisibility() {
  const card = document.getElementById("admin-publish-update-card");
  if (!card) return;
  const alreadyPublished =
    publishedAppVersion === null ||
    compareAppVersions(publishedAppVersion, APP_BUILD_VERSION) >= 0;
  card.classList.toggle("style-hidden", alreadyPublished);
}

function watchForAppUpdates() {
  if (!dbFirestore) return;
  try {
    dbFirestore
      .collection("meta")
      .doc("appVersion")
      .onSnapshot(
        (doc) => {
          publishedAppVersion = doc.exists
            ? String((doc.data() || {}).latest || "")
            : "";
          updatePublishCardVisibility();
          if (!doc.exists) return;
          const latest = (doc.data() || {}).latest;
          if (latest && compareAppVersions(latest, APP_BUILD_VERSION) > 0) {
            // فحص واحد كل 30 ثانية على الأكثر مهما تكررت الكتابة في القاعدة
            const wait = Math.max(0, 30000 - (Date.now() - lastVersionCheckAt));
            clearTimeout(metaVersionCheckTimer);
            metaVersionCheckTimer = setTimeout(checkVersionFile, wait);
          }
        },
        (error) => {
          console.warn("تنبيه أثناء التحقق من إصدار التطبيق:", error);
        },
      );
  } catch (err) {
    console.warn("خطأ في تفعيل التحقق من إصدار التطبيق:", err);
  }
}

// زر المديرة: يطلب من كل الأجهزة المفتوحة على نسخة قديمة أن تحدّث نفسها مرة واحدة
window.publishAppUpdateToAllDevices = async function () {
  const user = window.currentUser;
  if (!user || user.role !== SAFE_ROLES.ADMIN || !dbFirestore) return;
  if (
    !confirm(
      "سيُطلب من كل الأجهزة المفتوحة أن تحدّث نفسها مرة واحدة إلى هذه النسخة.\n\nهام: اضغطي هذا الزر بعد 30 دقيقة على الأقل من رفع الملفات (حتى يكون الموقع قد بدأ يقدّم النسخة الجديدة).\n\nمتابعة؟",
    )
  )
    return;
  const status = document.getElementById("publish-update-status");
  try {
    // التحقق أن الموقع يقدّم هذه النسخة فعلاً قبل الطلب من الأجهزة
    const res = await fetch(`version.json?nc=${Date.now()}`, {
      cache: "no-store",
    });
    const info = res.ok ? await res.json() : null;
    const uploadedAt = Date.parse(res.headers.get("last-modified") || "");
    if (!isNaN(uploadedAt) && Date.now() - uploadedAt < 30 * 60 * 1000) {
      const mins = Math.max(
        1,
        Math.ceil((30 * 60 * 1000 - (Date.now() - uploadedAt)) / 60000),
      );
      alert(
        `⏳ رُفعت الملفات قبل أقل من 30 دقيقة. انتظري نحو ${mins} دقيقة ثم اضغطي مرة أخرى (حتى يكون الموقع قد بدأ يقدّم النسخة الجديدة لكل الأجهزة).`,
      );
      return;
    }
    if (!info || info.version !== APP_BUILD_VERSION) {
      alert(
        "⚠️ الموقع لا يقدّم هذه النسخة بعد (أو لم يُرفع ملف version.json). انتظري قليلاً ثم أعيدي المحاولة.",
      );
      return;
    }
    await dbFirestore
      .collection("meta")
      .doc("appVersion")
      .set(
        { latest: APP_BUILD_VERSION, publishedAt: Date.now() },
        { merge: true },
      );
    if (status) status.textContent = "✅ تم: ستتحدّث الأجهزة المفتوحة خلال ثوانٍ";
    publishedAppVersion = APP_BUILD_VERSION;
    updatePublishCardVisibility();
    alert(
      "✅ تم: ستتحدّث الأجهزة المفتوحة خلال ثوانٍ.\n\nسيختفي هذا الزر الآن، ويظهر من جديد عند رفع نسخة جديدة.",
    );
  } catch (e) {
    console.warn("تعذّر نشر التحديث:", e);
    if (status) status.textContent = "⚠️ تعذّر الآن، حاولي لاحقاً";
  }
};

// المزامنة اللحظية الذكية بدون تكرار الحلقات
// عدد الأيام التي تُزامن لحظياً لمجموعتي الحضور والتسميع فقط (تكبران
// باستمرار مع الوقت). التاريخ الأقدم يبقى محفوظاً بأمان في Firestore
// ويُجلب عند الطلب فقط عبر ensureFullAttendanceTasmeeaHistory أدناه
// (تستخدمها صفحة التقارير عند الحاجة الفعلية لفترات أقدم).
const RECENT_SYNC_DAYS = 30;

function getRecentSyncCutoffDate(daysBack) {
  const d = new Date();
  d.setDate(d.getDate() - daysBack);
  return d.toISOString().split("T")[0];
}

// هل وصلت حسابات الدخول من الخادم نفسه في هذه الجلسة؟ (راجعي isUsersDataTrusted)
let usersServerSynced = false;
window.isUsersDataTrusted = function () {
  return usersServerSynced;
};

// التحقق من حساب المديرة أو الشاشة من الخادم نفسه (لا من ذاكرة الجهاز): يُستخدم قبل وصول
// الحسابات من الخادم (جهاز جديد أو بعد فتح البرنامج مباشرة) أو حين لا يوجد في الجهاز إلا الحساب
// الافتراضي. لا يُقبل الرقم الافتراضي 1234 إلا إذا لم يكن في القاعدة أي حساب من هذا النوع أصلاً
window.verifyPrivilegedLogin = async function (kind, userVal, passVal) {
  if (!dbFirestore) return { ok: false, reason: "offline" };
  const role = kind === "admin" ? SAFE_ROLES.ADMIN : SAFE_ROLES.SCREEN;
  const fromServer = { source: "server" };
  try {
    let docs = [];
    if (kind === "admin") {
      const [byRole, byName] = await Promise.all([
        dbFirestore
          .collection("users")
          .where("role", "==", SAFE_ROLES.ADMIN)
          .get(fromServer),
        dbFirestore
          .collection("users")
          .where("username", "in", ["123456", "admin"])
          .get(fromServer),
      ]);
      const m = new Map();
      [...byRole.docs, ...byName.docs].forEach((d) => m.set(d.id, d));
      docs = Array.from(m.values());
    } else {
      const snap = await dbFirestore
        .collection("users")
        .where("username", "==", "121212")
        .get(fromServer);
      docs = snap.docs;
    }
    const roleLessNames = kind === "admin" ? ["123456", "admin"] : ["121212"];
    const candidates = docs
      .map((d) => ({ id: d.id, ...(d.data() || {}) }))
      .filter(
        (u) =>
          u &&
          (u.role === role ||
            (!u.role && roleLessNames.includes(String(u.username)))),
      )
      .map((u) => (u.role ? u : { ...u, role }))
      .sort(
        (a, b) =>
          (String(b.username) === userVal) - (String(a.username) === userVal),
      );

    if (candidates.length === 0) {
      // لا يوجد في القاعدة حساب من هذا النوع أصلاً (تشغيل أول): يبقى الحساب الافتراضي كما كان.
      // قد تكون المزامنة أزالته من الجهاز (تستبدل الحسابات بنسخة السحابة)، فيُعاد محلياً فقط
      if (!Array.isArray(window.appStore.users)) window.appStore.users = [];
      let seed = window.appStore.users.find(
        (u) => u && u._localSeed && u.role === role,
      );
      if (!seed) {
        seed = {
          id: kind === "admin" ? "u_admin_main" : "u_screen_fixed",
          name: kind === "admin" ? "المديرة" : "نجمات التميز",
          role,
          username: kind === "admin" ? "123456" : "121212",
          pass: "1234",
          phone: "",
          status: "active",
          createdAt: Date.now(),
          _localSeed: true,
        };
        window.appStore.users.push(seed);
        saveLocalStore();
      }
      if (passVal === String(seed.pass || "1234"))
        return { ok: true, user: seed };
      return { ok: false, reason: "wrong" };
    }

    const match = candidates.find((u) => String(u.pass || "1234") === passVal);
    // نسخة الخادم هي المرجع: تُحدَّث في الجهاز، ويُزال الحساب الافتراضي من النوع نفسه
    if (!Array.isArray(window.appStore.users)) window.appStore.users = [];
    candidates.forEach((item) => {
      const idx = window.appStore.users.findIndex(
        (u) => u && String(u.id) === String(item.id),
      );
      if (idx > -1) {
        const merged = { ...window.appStore.users[idx], ...item };
        delete merged._localSeed;
        window.appStore.users[idx] = merged;
      } else {
        window.appStore.users.push(item);
      }
    });
    window.appStore.users = window.appStore.users.filter(
      (u) => !(u && u._localSeed && u.role === role),
    );
    saveLocalStore();
    if (!match) return { ok: false, reason: "wrong" };
    return {
      ok: true,
      user:
        window.appStore.users.find((u) => String(u.id) === String(match.id)) ||
        match,
    };
  } catch (e) {
    console.warn("تعذّر التحقق من الحساب في الخادم:", e);
    return { ok: false, reason: "offline" };
  }
};

function setupRealtimeCloudSync() {
  if (!dbFirestore || isSyncInitialized) return;
  isSyncInitialized = true;

  // ملاحظة: "logs" غير موجودة هنا عمداً. لا توجد أي شاشة في التطبيق
  // تعرض سجل العمليات (تم التأكد من ذلك في admin.js)، وبالتالي فإن
  // مزامنته اللحظية الكاملة كانت تستهلك قراءات دون أي استخدام فعلي.
  // الكتابة إلى logs عبر addSystemLog تبقى تماماً كما هي، والسجل الكامل
  // يبقى محفوظاً بأمان في Firestore ويمكن مراجعته منه مباشرة كالمعتاد.
  //
  // كذلك "tests" / "teacherLogs" / "financeRevenues" / "financeExpenses" /
  // "payroll" غير موجودة هنا عمداً أيضاً: لا تحتاج مزامنة لحظية دائمة لأنها
  // نادراً ما تتغيّر من مستخدمة أخرى بنفس اللحظة، فتُجلب عند الحاجة الفعلية
  // فقط (عند فتح شاشتها) عبر refreshOnDemandCollections أدناه، بدل إبقاء
  // اتصال مفتوح عليها طوال الجلسة.
  const allCollections = [
    "users",
    "students",
    "teachers",
    "circles",
    "attendance",
    "teacherAttendance",
    "tasmeea",
    "tasmeeaKashf",
    "notifications",
    "messages",
    "screenOrder",
    "settings",
  ];

  // مجموعتا الحضور والتسميع فقط تُقيَّدان بنافذة زمنية حديثة، لأنهما
  // الأكبر تراكماً والأكثر استهلاكاً للقراءات مع تراكم الأشهر.
  const dateScopedCollections = ["attendance", "tasmeea"];
  const recentCutoffDate = getRecentSyncCutoffDate(RECENT_SYNC_DAYS);

  allCollections.forEach((colName) => {
    try {
      const colRef = dateScopedCollections.includes(colName)
        ? dbFirestore.collection(colName).where("date", ">=", recentCutoffDate)
        : dbFirestore.collection(colName);

      colRef.onSnapshot(
        (snapshot) => {
          // تجاهل الإشعار إذا كان التعديل قد صدر محلياً للتو لتفادي تكرار القراءة
          if (snapshot.metadata.hasPendingWrites) return;

          // أول نسخة من الخادم نفسه (لا من ذاكرة الجهاز) لحسابات الدخول: بعدها تُعدّ حسابات هذا
          // الجهاز موثوقة فيُتحقق من دخول المديرة والشاشة محلياً (قبلها يُتحقق من الخادم)
          if (colName === "users" && !snapshot.metadata.fromCache)
            usersServerSynced = true;

          if (!snapshot.empty) {
            const items = snapshot.docs.map((doc) => ({
              id: doc.id,
              ...doc.data(),
            }));

            if (colName === "settings") {
              window.appStore.settings = items[0] || SAFE_DEFAULT_SETTINGS;
              if (typeof applyAppIdentity === "function") applyAppIdentity();
            } else if (colName === "screenOrder") {
              window.appStore.screenOrder = items[0]?.order || [];
              // ترقية من حقل "الكأس المفرد" القديم إلى قائمة (كأس واحدة لكل حلقة) دون
              // فقدان أي اختيار سابق كانت قد حدّدته المديرة قبل هذا التحديث
              const cloudTrophyIds = items[0]?.trophyStudentIds;
              window.appStore.trophyStudentIds = Array.isArray(cloudTrophyIds)
                ? cloudTrophyIds
                : items[0]?.trophyStudentId
                  ? [items[0].trophyStudentId]
                  : [];
              // اختيارات "المركز الأول" لكل أسبوع (تبقى محفوظة لتقرير التميز)
              const firstPlace = items[0]?.firstPlaceByWeek;
              window.appStore.firstPlaceByWeek =
                firstPlace &&
                typeof firstPlace === "object" &&
                !Array.isArray(firstPlace)
                  ? firstPlace
                  : {};
              // التحكم الكامل في التميز وأقسام الشاشة والكؤوس لكل أسبوع (دفعة 2026-12-22)
              const scrObj = (v) =>
                v && typeof v === "object" && !Array.isArray(v) ? v : {};
              window.appStore.tamayuzOverrides = scrObj(items[0]?.tamayuzOverrides);
              window.appStore.trophyByWeek = scrObj(items[0]?.trophyByWeek);
              window.appStore.screenSlides = scrObj(items[0]?.screenSlides);
              const scrWeek = parseInt(items[0]?.screenTamayuzWeek, 10);
              window.appStore.screenTamayuzWeek = scrWeek >= 1 ? scrWeek : 0;
            } else {
              window.appStore[colName] = items;
            }

            saveLocalStore();

            // حساب أُوقف (أو طالبة أُرشفت) أثناء دخول صاحبته: تُخرج فوراً
            if (
              ["users", "students", "teachers"].includes(colName) &&
              typeof enforceBlockedAccountLogout === "function" &&
              enforceBlockedAccountLogout()
            )
              return;

            // تحديث الواجهة فقط إذا كان المستخدم مسجلاً للدخول بالفعل
            if (window.currentUser && typeof refreshActiveView === "function") {
              const activeView = document.querySelector(
                ".content-view.active",
              )?.id;
              if (activeView) refreshActiveView(activeView);
            }
          }
        },
        (error) => {
          console.warn(`تنبيه أثناء الاستماع لمجموعة (${colName}):`, error);
        },
      );
    } catch (err) {
      console.warn(`خطأ في ربط المزامنة لـ ${colName}:`, err);
    }
  });
}

// جلب كامل تاريخ الحضور والتسميع عند الحاجة الفعلية فقط (مثلاً صفحة
// التقارير عند طلب فترة أقدم من النافذة اللحظية المحدودة أعلاه).
// هذه قراءة واحدة (get) وليست استماعاً دائماً، فلا تتكرر تلقائياً،
// وتُستبدل بها بيانات appStore مؤقتاً بالنسخة الكاملة لهذه الجلسة فقط.
// sinceDate اختياري (YYYY-MM-DD): إن مُرِّر، تُجلب السجلات من هذا التاريخ فقط
// بدل كامل التاريخ منذ إنشاء الدار - يقلل القراءات كثيراً مع تراكم السنوات،
// طالما التقرير المطلوب فعلياً لا يحتاج تاريخاً أقدم منه. بدون تمرير القيمة
// يبقى السلوك القديم (جلب كل شيء) كما هو تماماً لضمان عدم كسر أي استدعاء آخر.
window.ensureFullAttendanceTasmeeaHistory = async function (sinceDate) {
  if (!dbFirestore) return;
  try {
    const attCol = dbFirestore.collection("attendance");
    const tasmCol = dbFirestore.collection("tasmeea");
    const attQuery = sinceDate
      ? attCol.where("date", ">=", sinceDate)
      : attCol;
    const tasmQuery = sinceDate
      ? tasmCol.where("date", ">=", sinceDate)
      : tasmCol;
    const [attSnap, tasmSnap] = await Promise.all([
      attQuery.get(),
      tasmQuery.get(),
    ]);
    window.appStore.attendance = attSnap.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));
    window.appStore.tasmeea = tasmSnap.docs.map((doc) => ({
      id: doc.id,
      ...doc.data(),
    }));
    saveLocalStore();
  } catch (e) {
    console.warn("تعذر جلب التاريخ الكامل لأغراض التقارير:", e);
  }
};

// المجموعات التي لا تُزامَن لحظياً بشكل دائم (راجع setupRealtimeCloudSync)
// وتُجلب فقط عند فتح شاشتها الفعلية، مع الدالة التي تُعيد رسم كل شاشة بعد الجلب
const ON_DEMAND_COLLECTIONS = {
  "view-tests": ["tests"],
  "view-finance": ["financeRevenues", "financeExpenses", "payroll"],
};
const ON_DEMAND_RENDER = {
  "view-tests": () => {
    if (typeof renderTestsTable === "function") renderTestsTable();
  },
  "view-finance": () => {
    if (typeof renderFinanceReports === "function") renderFinanceReports();
  },
};

// تجلب مجموعات (tests/teacherLogs/finance...) عند فتح شاشتها فقط بدل إبقائها
// مُزامَنة لحظياً طوال الجلسة - قراءة واحدة (get) عند كل زيارة للشاشة، وليست
// استماعاً دائماً. تُستدعى من refreshActiveView في app.js دون أن تحجب عرض
// البيانات الموجودة أصلاً (تُعيد الرسم فقط بعد اكتمال الجلب).
window.refreshOnDemandCollections = async function (viewId) {
  let names = ON_DEMAND_COLLECTIONS[viewId];
  if (!dbFirestore || !names) return;
  // مسير الرواتب للمديرة فقط: لا يُنزَّل على جوال أي معلمة، ويُمسح إن وُجد منه شيء قديم
  const isAdminUser =
    window.currentUser && window.currentUser.role === SAFE_ROLES.ADMIN;
  if (!isAdminUser && names.includes("payroll")) {
    names = names.filter((n) => n !== "payroll");
    if ((window.appStore.payroll || []).length) {
      window.appStore.payroll = [];
      saveLocalStore();
    }
  }
  try {
    const snaps = await Promise.all(
      names.map((name) => dbFirestore.collection(name).get()),
    );
    snaps.forEach((snap, idx) => {
      window.appStore[names[idx]] = snap.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      }));
    });
    saveLocalStore();
    const rerender = ON_DEMAND_RENDER[viewId];
    if (rerender) rerender();
  } catch (e) {
    console.warn(`تعذر تحديث بيانات (${viewId}) عند الطلب:`, e);
  }
};

// ==========================================================================
// توافق مع واجهات برنامج الرجال (التي نُقلت كما هي). مزامنة برنامج النساء لحظية دائماً لكل
// المستخدمات (onSnapshot أعلاه)، فهذه الدوال بسيطة أو لا تفعل شيئاً، ولا تقرأ ولا تكتب أي
// بيانات إضافية. مزامنة الرجال المطوّرة لم تُنقل بعد.
// ==========================================================================
window.studentDataStatus = "idle";
window.isFullDataTrusted = function () {
  return usersServerSynced;
};
window.isFullCloudSyncDue = function () {
  return false;
};
window.isUserLiveSyncActive = function () {
  return isSyncInitialized;
};
window.isScreenLiveSyncActive = function () {
  return isSyncInitialized;
};
window.startLiveUpdatesForUser = function () {};
window.stopLiveUpdatesForUser = function () {};
window.startScreenLiveSync = function () {};
window.stopScreenLiveSync = function () {};
window.startStudentScopedSync = async function () {};
window.updatePendingWritesIndicator = function () {};
window.isDocTombstoned = function () {
  return false;
};
window.ensureFullDataThenRetry = function () {
  return false;
};
window.tryCloudStudentLookupThenRetry = function () {
  return false;
};
// البيانات تصل لحظياً من الخادم، فلا حاجة لمزامنة كاملة: يُرجع "full" إن كان الاتصال قائماً
window.syncAndPurgeDataFromCloud = async function () {
  return dbFirestore && isSyncInitialized ? "full" : "failed";
};

function stampMillisCompat(v) {
  if (!v) return 0;
  if (typeof v === "number") return v;
  if (typeof v.toMillis === "function") return v.toMillis();
  if (typeof v.seconds === "number") return v.seconds * 1000;
  return 0;
}
// مؤشر "آخر ما جُلب" لسجل عمليات المعلمات: بوقت العملية نفسها (timestamp)
function newSyncCursor() {
  return { upd: 0 };
}
function advanceSyncCursor(cursor, data) {
  if (!cursor || !data) return;
  const t = stampMillisCompat(data.timestamp);
  if (t > cursor.upd && t <= Date.now() + 5 * 60 * 1000) cursor.upd = t;
}
function cloudDocToLocalItem(doc) {
  return { id: doc.id, ...(doc.data() || {}) };
}
// الجديد فقط منذ آخر جلب (مع هامش 10 دقائق لاختلاف ساعات الأجهزة)
async function fetchChangedCloudDocs(col, cursor) {
  if (!dbFirestore) return [];
  const from = Math.max(0, ((cursor && cursor.upd) || 0) - 10 * 60 * 1000);
  const snap = await dbFirestore
    .collection(col)
    .where("timestamp", ">=", from)
    .get();
  return snap.docs;
}
// دمج عناصر من الخادم مع المحلية بالمعرّف (تحديث أو إضافة فقط، بلا حذف)
function mergeCloudItemsIntoLocal(col, cloudItems) {
  if (!Array.isArray(window.appStore[col])) window.appStore[col] = [];
  const list = window.appStore[col];
  (cloudItems || []).forEach((item) => {
    if (!item || !item.id) return;
    const idx = list.findIndex((x) => x && String(x.id) === String(item.id));
    if (idx > -1) list[idx] = { ...list[idx], ...item };
    else list.push(item);
  });
  saveLocalStore();
}

// دالة تنفيذ التصفير اليدوي الآمن عند طلب الإدارة فقط
window.executeSafeOperationalReset = async function () {
  const confirmAction = confirm(
    "هل أنتِ متأكدة من تصفير سجلات التحضير والتسميع والاختبارات والإشعارات السابقة؟\n(الطالبات والمعلمات والحلقات لن تتأثر نهائياً).",
  );
  if (!confirmAction) return;

  const collectionsToPurge = [
    "attendance",
    "teacherAttendance",
    "tasmeea",
    "tests",
    "notifications",
    "messages",
    "screenOrder",
  ];

  collectionsToPurge.forEach((key) => {
    window.appStore[key] = [];
  });

  saveLocalStore();

  if (isFirebaseOnline && dbFirestore) {
    for (const colName of collectionsToPurge) {
      try {
        const snapshot = await dbFirestore.collection(colName).get();
        if (!snapshot.empty) {
          const batch = dbFirestore.batch();
          snapshot.docs.forEach((d) => {
            batch.delete(d.ref);
          });
          await batch.commit();
        }
      } catch (e) {
        console.error(`خطأ أثناء تصفير ${colName}:`, e);
      }
    }
  }

  alert(
    "✅ تم تصفير كافة السجلات التشغيلية السابقة بنجاح وبدء دورة جديدة نظيفة!",
  );
  if (typeof refreshAllViews === "function") refreshAllViews();
};

// حفظ أو حذف مستند في السحابة بأمان فوري مع إظهار تنبيه في حال حدوث خطأ
async function saveToCloud(collectionName, docId, data, isDelete = false) {
  console.log(
    `🔍 [DIAG] ${new Date().toLocaleTimeString("ar-SA")} — ${isDelete ? "حذف" : "كتابة"} في [${collectionName}] docId=${docId}`,
  );
  saveLocalStore();

  // ===== تشخيص مؤقت: تسجيل "بصمة" آخر جهاز/متصفح قام بالكتابة =====
  // يُحذف هذا الجزء لاحقاً بعد إيجاد سبب الكتابة المستمرة. يتيح لك
  // معرفة مصدر أي عملية كتابة مباشرة من Firebase Console (مستند
  // meta/lastWriteDebug) دون الحاجة لفحص كل جهاز يدوياً.
  if (isFirebaseOnline && dbFirestore) {
    dbFirestore
      .collection("meta")
      .doc("lastWriteDebug")
      .set(
        {
          collectionName,
          docId: String(docId),
          isDelete: !!isDelete,
          userAgent: navigator.userAgent,
          currentUser:
            (window.currentUser && window.currentUser.name) || "غير مسجل دخول",
          at: Date.now(),
          atReadable: new Date().toLocaleString("ar-SA"),
        },
        { merge: true },
      )
      .catch(() => {});
  }

  if (isFirebaseOnline && dbFirestore) {
    try {
      if (isDelete) {
        await dbFirestore
          .collection(collectionName)
          .doc(String(docId))
          .delete();
      } else {
        await dbFirestore
          .collection(collectionName)
          .doc(String(docId))
          .set(data, { merge: true });
      }
      return true;
    } catch (e) {
      console.error(`❌ فشل الحفظ في السحابة [${collectionName}]:`, e);
      alert(
        `⚠️ تعذر رفع التعديل إلى قاعدة البيانات السحابية!\nالخطأ: ${e.message}`,
      );
      return false;
    }
  }
  return false;
}

// تسجيل عملية جديدة في سجل العمليات Logs
let __lastLogSignature = null;
let __lastLogSignatureTime = 0;

function addSystemLog(actionDesc) {
  const currentUser = window.currentUser || { name: "النظام" };
  const now = new Date();
  const timeString = `${now.getFullYear()}/${now.getMonth() + 1}/${now.getDate()} ${now.toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit" })}`;
  const nowMs = Date.now();

  const newLog = {
    id: "log_" + nowMs,
    userName: currentUser.name,
    action: actionDesc,
    timestamp: timeString,
    createdAt: nowMs,
  };

  if (!Array.isArray(window.appStore.logs)) window.appStore.logs = [];
  window.appStore.logs.unshift(newLog);
  if (window.appStore.logs.length > 200) {
    window.appStore.logs.pop();
  }

  // حماية بسيطة: إذا تكرر نفس الإجراء لنفس المستخدم خلال أقل من ثانية
  // (وهو ما لا يحدث في الاستخدام الطبيعي)، يتم تجاهل الرفع للسحابة فقط
  // لمنع أي حلقة غير مقصودة من إغراق حصة الكتابة، دون التأثير على
  // السجل المحلي أو على أي استخدام طبيعي للتطبيق.
  const signature = currentUser.name + "|" + actionDesc;
  if (
    signature === __lastLogSignature &&
    nowMs - __lastLogSignatureTime < 1000
  ) {
    return;
  }
  __lastLogSignature = signature;
  __lastLogSignatureTime = nowMs;

  saveToCloud("logs", newLog.id, newLog);
}

// تشغيل الفايربيز عند تحميل الصفحة
document.addEventListener("DOMContentLoaded", () => {
  initFirebaseApp();
});

// ==========================================================================
// كلمة مرور الطالب. الحساب المعتمد هو سجل users الذي معرّفه = معرّف الطالب، ولا يُعتمد غيره إلا
// إن لم يوجد: السجلات القديمة المرتبطة برقم الهوية (اسم المستخدم = رقم الهوية)، ثم بالجوال إن لم
// يوجد شيء (الإخوة يشتركون أحياناً في جوال ولي الأمر فكان الطالب يُطابَق بحساب أخيه).
// سبب أن كلمة المرور كانت "لا تتغير": الدخول كان يقارن بأول سجل يطابق (قد يكون سجلاً قديماً
// برقم 1111)، وبنسخة الجهاز وإن كانت قديمة، والحفظ كان يُعلن النجاح قبل تأكيد الخادم.
// ==========================================================================
const STUDENT_DEFAULT_PASS = "1111";
const WEAK_STUDENT_PASSWORDS = ["1111", "1234"];
window.STUDENT_DEFAULT_PASS = STUDENT_DEFAULT_PASS;
window.WEAK_STUDENT_PASSWORDS = WEAK_STUDENT_PASSWORDS;

function isStudentAccountRole(u) {
  return !u.role || u.role === SAFE_ROLES.STUDENT || u.role === "student";
}

window.getStudentAccountRecs = function (stu) {
  if (!stu || !stu.id) return [];
  const users = (window.appStore && window.appStore.users) || [];
  const sid = String(stu.id);
  const nat = String(stu.nationalId || "").trim();
  const canon = users.find((u) => u && !u._localSeed && String(u.id) === sid);
  let others = nat
    ? users.filter(
        (u) =>
          u &&
          u !== canon &&
          !u._localSeed &&
          String(u.id) !== sid &&
          isStudentAccountRole(u) &&
          String(u.username || "").trim() === nat,
      )
    : [];
  if (!canon && !others.length) {
    const ph = String(stu.phone || "").trim();
    if (ph)
      others = users.filter(
        (u) =>
          u &&
          !u._localSeed &&
          isStudentAccountRole(u) &&
          String(u.username || "").trim() === ph,
      );
  }
  return canon ? [canon].concat(others) : others;
};

function canonicalStudentAccount(stu, recs) {
  return recs.find((r) => String(r.id) === String(stu.id)) || null;
}

window.studentPasswordMatches = function (stu, passVal) {
  const p = String(passVal || "");
  const recs = window.getStudentAccountRecs(stu);
  if (!recs.length) return p === STUDENT_DEFAULT_PASS;
  const canon = canonicalStudentAccount(stu, recs);
  if (canon) return String(canon.pass || STUDENT_DEFAULT_PASS) === p;
  return recs.some((r) => String(r.pass || STUDENT_DEFAULT_PASS) === p);
};

// true = كلمة مروره الافتراضية/الضعيفة فيجب تغييرها، false = غيّرها، null = لا يُعرف بعد (لا سجل في الجهاز)
window.studentNeedsPasswordChange = function (stu) {
  const recs = window.getStudentAccountRecs(stu);
  if (!recs.length) return null;
  const rec = canonicalStudentAccount(stu, recs) || recs[0];
  return WEAK_STUDENT_PASSWORDS.includes(
    String(rec.pass || STUDENT_DEFAULT_PASS),
  );
};

// قبل التحقق من كلمة مرور الطالب: يُقرأ حسابه من الخادم نفسه (قراءة واحدة غالباً) فلا تُقارن
// بنسخة جهاز قديمة. بلا اتصال: تبقى نسخة الجهاز كما هي. لا يُكتب أي شيء في الخادم
window.refreshStudentAccountFromServer = async function (stu) {
  if (!dbFirestore || !stu || !stu.id) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  const sid = String(stu.id);
  const nat = String(stu.nationalId || "").trim();
  let timer = null;
  const withTimeout = (p) =>
    Promise.race([
      p,
      new Promise((_, rej) => {
        timer = setTimeout(() => rej(new Error("timeout")), 7000);
      }),
    ]).finally(() => clearTimeout(timer));
  try {
    const col = dbFirestore.collection("users");
    const items = [];
    const doc = await withTimeout(col.doc(sid).get({ source: "server" }));
    if (doc.exists) {
      items.push(cloudDocToLocalItem(doc));
    } else if (nat) {
      const snap = await withTimeout(
        col.where("username", "==", nat).get({ source: "server" }),
      );
      snap.docs.forEach((d) => items.push(cloudDocToLocalItem(d)));
    }
    if (!Array.isArray(window.appStore.users)) window.appStore.users = [];
    items.forEach((item) => {
      if (!item || !item.id || window.isDocTombstoned("users", item.id)) return;
      const idx = window.appStore.users.findIndex(
        (u) => u && String(u.id) === String(item.id),
      );
      if (idx > -1) {
        const cur = window.appStore.users[idx];
        const merged = cur && cur._localSeed ? { ...item } : { ...cur, ...item };
        delete merged._localSeed;
        window.appStore.users[idx] = merged;
      } else {
        window.appStore.users.push(item);
      }
    });
    if (items.length) saveLocalStore();
    return true;
  } catch (e) {
    console.warn("تعذّر قراءة حساب الطالب من الخادم (تُستعمل نسخة الجهاز):", e);
    return false;
  }
};

// حفظ كلمة مرور الطالب الجديدة: لا يُعلن النجاح إلا بعد تأكيد الخادم. تُكتب في حسابه المعتمد
// (ويُنشأ إن لم يوجد) وفي سجلاته القديمة المعروفة في الجهاز حتى تتطابق كلها
window.saveStudentNewPassword = async function (user, newPass) {
  const pass = String(newPass || "").trim();
  if (!user || !user.id || !pass) return { ok: false, reason: "invalid" };
  if (!isFirebaseOnline || !dbFirestore) return { ok: false, reason: "offline" };
  if (typeof navigator !== "undefined" && navigator.onLine === false)
    return { ok: false, reason: "offline" };
  const sid = String(user.id);
  const stu =
    (window.appStore.students || []).find((s) => s && String(s.id) === sid) ||
    {};
  const ref = { ...stu, id: sid };
  const recs = window.getStudentAccountRecs(ref);
  const canon = canonicalStudentAccount(ref, recs);
  const now = Date.now();
  const writes = [];
  if (canon) {
    writes.push(
      saveToCloud("users", sid, { id: sid, pass, passChangedAt: now }),
    );
  } else {
    writes.push(
      saveToCloud("users", sid, {
        id: sid,
        name: stu.name || user.name || "",
        phone: stu.phone || stu.parentPhone || user.phone || "",
        role: "student",
        username: stu.nationalId || stu.phone || sid,
        pass,
        passChangedAt: now,
        status: "active",
        createdAt: now,
      }),
    );
  }
  recs
    .filter((r) => r !== canon)
    .forEach((r) =>
      writes.push(
        saveToCloud("users", String(r.id), {
          id: String(r.id),
          pass,
          passChangedAt: now,
        }),
      ),
    );
  let timer = null;
  const res = await Promise.race([
    Promise.all(writes),
    new Promise((r) => {
      timer = setTimeout(() => r("timeout"), 15000);
    }),
  ]);
  clearTimeout(timer);
  if (res === "timeout") return { ok: false, reason: "timeout" };
  if (!Array.isArray(res) || !res.every((x) => x === true))
    return { ok: false, reason: "failed" };
  // نسخة الجهاز: الحفظ في هذا البرنامج لا يحدّثها تلقائياً، فتُحدَّث بعد تأكيد الخادم
  if (!Array.isArray(window.appStore.users)) window.appStore.users = [];
  if (canon) {
    canon.pass = pass;
    canon.passChangedAt = now;
  } else {
    window.appStore.users.push({
      id: sid,
      name: stu.name || user.name || "",
      phone: stu.phone || stu.parentPhone || user.phone || "",
      role: "student",
      username: stu.nationalId || stu.phone || sid,
      pass,
      passChangedAt: now,
      status: "active",
      createdAt: now,
    });
  }
  recs
    .filter((r) => r !== canon)
    .forEach((r) => {
      r.pass = pass;
      r.passChangedAt = now;
    });
  saveLocalStore();
  return { ok: true };
};
