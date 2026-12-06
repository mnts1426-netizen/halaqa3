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

// الإعدادات الافتراضية
const SAFE_DEFAULT_SETTINGS = window.DEFAULT_SETTINGS || {
  orgName: "دار المُهتدية النسائية",
  subTitle: "جامع الهدى",
  directorName: "المديرة",
  logoNew: "logo12.jpeg",
  logoOld: "",
  logoLogin: "logo111.png",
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
  tests: [],
  notifications: [],
  messages: [],
  screenOrder: [],
  circlesOrder: [],
  trophyStudentId: null,
  trophyStudentIds: [],
  settings: { ...SAFE_DEFAULT_SETTINGS },
  logs: [],
  teacherLogs: [],
  financeRevenues: [],
  financeExpenses: [],
  payroll: [],
};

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

// تحميل البيانات وربط المزامنة الفورية وترحيل البيانات للسحابة مرة واحدة فقط
function loadInitialData() {
  const localData = localStorage.getItem(STORAGE_KEY);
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

    // ترحيل البيانات إلى السحابة مرة واحدة فقط إذا لم يسبق ترحيلها.
    // يتم التحقق محلياً أولاً (سريع، بدون قراءة)، ثم مركزياً من Firestore
    // نفسه، حتى لا يُعاد الترحيل الكامل من أي جهاز/متصفح جديد يفتح
    // التطبيق لأول مرة (وهو ما كان يسبب طفرات كبيرة في عمليات الكتابة).
    const migrationDoneKey = "HALAQAT_MIGRATION_COMPLETED_V1";
    if (!localStorage.getItem(migrationDoneKey)) {
      checkAndRunCloudMigration(migrationDoneKey);
    }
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

// إنشاء الحسابات الافتراضية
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
      phone: "0500000000",
      status: "active",
      createdAt: Date.now(),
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
      phone: "0500000000",
      status: "active",
      createdAt: Date.now(),
    });
  }
}

// دالة توحيد الرقم السري محلياً دون إغراق السحابة بعمليات كتابة
function migrateAllPasswordsRoleBased() {
  if (Array.isArray(window.appStore.users)) {
    window.appStore.users.forEach((user) => {
      if (user.role === SAFE_ROLES.STUDENT || user.role === "student") {
        if (user.pass !== "1111") user.pass = "1111";
      } else if (user.role === SAFE_ROLES.TEACHER || user.role === "teacher") {
        if (!user.pass || user.pass === "") user.pass = "1234";
      }
    });
  }

  if (Array.isArray(window.appStore.students)) {
    window.appStore.students.forEach((stu) => {
      let userRec = (window.appStore.users || []).find((u) => u.id === stu.id);
      if (!userRec) {
        userRec = {
          id: stu.id,
          name: stu.name,
          phone: stu.phone || stu.parentPhone,
          role: "student",
          username: stu.nationalId || stu.phone || stu.id,
          pass: "1111",
          status: stu.status || "active",
          createdAt: stu.createdAt || Date.now(),
        };
        window.appStore.users.push(userRec);
      }
    });
  }
}

// حفظ الحالة في التخزين المحلي
function saveLocalStore() {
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
        phone: "0500000000",
        status: "active",
        createdAt: baseTime,
      },
      {
        id: "u_screen_fixed",
        name: "نجمات التميز",
        role: SAFE_ROLES.SCREEN,
        username: "121212",
        pass: "1234",
        phone: "0500000000",
        status: "active",
        createdAt: baseTime,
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

// ===== نظام كشف التحديثات التلقائي =====
// عند عمل إصلاح مهم مستقبلاً: غيّري القيمة التالية إلى نص جديد مختلف
// (مثلاً تاريخ اليوم)، ثم بعد النشر حدّثي حقل "latest" في مستند
// meta/appVersion على Firestore ليطابق نفس القيمة. عندها أي جهاز
// يشغّل نسخة قديمة سيكتشف ذلك فوراً (بدون انتظار) ويُعيد تحميل
// الصفحة تلقائياً، فيحصل على آخر إصلاحات الكود دون أي تدخل يدوي.
const APP_BUILD_VERSION = "2026-08-31-3";

function watchForAppUpdates() {
  if (!dbFirestore) return;
  try {
    dbFirestore
      .collection("meta")
      .doc("appVersion")
      .onSnapshot(
        (doc) => {
          if (!doc.exists) return;
          const latest = doc.data().latest;
          if (latest && latest !== APP_BUILD_VERSION) {
            console.warn(
              "⚠️ يوجد إصدار أحدث من التطبيق، سيتم تحديث الصفحة تلقائياً...",
            );
            window.location.reload();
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
            } else {
              window.appStore[colName] = items;
            }

            saveLocalStore();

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
  "view-dashboard": ["teacherLogs"],
};
const ON_DEMAND_RENDER = {
  "view-tests": () => {
    if (typeof renderTestsTable === "function") renderTestsTable();
  },
  "view-finance": () => {
    if (typeof renderFinanceReports === "function") renderFinanceReports();
  },
  "view-dashboard": () => {
    if (typeof renderTeacherLogsTable === "function") renderTeacherLogsTable();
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
    } catch (e) {
      console.error(`❌ فشل الحفظ في السحابة [${collectionName}]:`, e);
      alert(
        `⚠️ تعذر رفع التعديل إلى قاعدة البيانات السحابية!\nالخطأ: ${e.message}`,
      );
    }
  }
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
