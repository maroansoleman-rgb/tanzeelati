export const LOCALES = ["ar", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
export const dirOf = (l: Locale) => (l === "ar" ? "rtl" : "ltr");

const en = {
  appName: "TestPilot AI",
  nav: { dashboard: "Dashboard", projects: "Projects", newProject: "New Project", testRuns: "Test Runs", testPlans: "Test Plans", defects: "Defects", reports: "Reports", settings: "Settings" },
  phase: "Phase {n}",
  common: { loading: "Loading…", save: "Save", cancel: "Cancel", delete: "Delete", edit: "Edit", create: "Create", search: "Search", retry: "Try again", error: "Something went wrong.", notAvailable: "Not available yet", previous: "Previous", next: "Next", logout: "Log out", language: "Language", theme: "Theme", light: "Light", dark: "Dark", menu: "Menu", page: "Page {p} of {n}" },
  auth: { signIn: "Sign in", username: "Username", password: "Password", setupTitle: "Create the administrator account", setupHint: "No users exist yet. The first account becomes the administrator.", createAccount: "Create account", passwordHint: "At least 10 characters.", invalid: "Invalid username or password.", rateLimited: "Too many attempts. Try again later.", registrationClosed: "Registration is closed." },
  dashboard: {
    title: "Dashboard", totalProjects: "Total projects", totalRuns: "Test runs", passed: "Passed tests", failed: "Failed tests", critical: "Critical defects",
    notImplemented: "Test execution is not implemented yet (planned for Phase 3), so this metric is not available. No placeholder number is shown.",
    recentProjects: "Recent projects", recentActivity: "Recent activity", history: "Test history", health: "Project health",
    noProjects: "No projects yet.", noActivity: "No activity yet.", noHistory: "No test runs yet. History will appear here once tests can be executed.", noHealth: "Project health requires test results, which do not exist yet.", createFirst: "Create your first project",
  },
  projects: { title: "Projects", searchPlaceholder: "Search by name", empty: "No projects match.", name: "Project name", description: "Description", created: "Created", updated: "Updated", new: "New Project", createdToast: "Project created.", savedToast: "Project saved.", deletedToast: "Project deleted.", confirmDelete: "Delete this project? This cannot be undone.", nameTaken: "A project with this name already exists.", total: "{n} total" },
  detail: {
    stack: "Technology stack", stackNone: "Not analyzed yet. Project analysis is planned for Phase 2.", versions: "Versions and source archive", versionsNone: "No source uploaded yet. Secure ZIP upload is planned for Phase 2.",
    runs: "Test runs", runsNone: "No test runs. Test execution is planned for Phase 3.", defects: "Defects", defectsNone: "No defects recorded. Defect management is planned for Phase 6.", reports: "Reports", reportsNone: "No reports. Report generation is planned for Phase 7.",
  },
  coming: { title: "Not implemented yet", body: "This feature is planned for Phase {n} of the roadmap. It is listed here so you can see the product direction, but nothing on this page works yet.", back: "Back to dashboard" },
  settings: { title: "Settings", account: "Account", role: "Role", appearance: "Appearance", aboutTitle: "About this build", about: "Phase 1: project management, authentication, audit log and dashboard shell. Upload, analysis and test execution are not implemented yet." },
  activity: { "project.create": "Project created", "project.update": "Project updated", "project.delete": "Project deleted", "auth.login.success": "Signed in", "auth.logout": "Signed out", "auth.register": "Account created", "access.not_found": "Access to a missing project was attempted" },
};
export type Dict = typeof en;

const ar: Dict = {
  appName: "TestPilot AI",
  nav: { dashboard: "لوحة التحكم", projects: "المشاريع", newProject: "مشروع جديد", testRuns: "تشغيلات الاختبار", testPlans: "خطط الاختبار", defects: "العيوب", reports: "التقارير", settings: "الإعدادات" },
  phase: "المرحلة {n}",
  common: { loading: "جارٍ التحميل…", save: "حفظ", cancel: "إلغاء", delete: "حذف", edit: "تعديل", create: "إنشاء", search: "بحث", retry: "حاول مجدداً", error: "حدث خطأ ما.", notAvailable: "غير متاح بعد", previous: "السابق", next: "التالي", logout: "تسجيل الخروج", language: "اللغة", theme: "المظهر", light: "فاتح", dark: "داكن", menu: "القائمة", page: "صفحة {p} من {n}" },
  auth: { signIn: "تسجيل الدخول", username: "اسم المستخدم", password: "كلمة المرور", setupTitle: "إنشاء حساب المدير", setupHint: "لا يوجد مستخدمون بعد. أول حساب يُنشأ يصبح المدير.", createAccount: "إنشاء الحساب", passwordHint: "10 أحرف على الأقل.", invalid: "اسم المستخدم أو كلمة المرور غير صحيحة.", rateLimited: "محاولات كثيرة. حاول لاحقاً.", registrationClosed: "التسجيل مغلق." },
  dashboard: {
    title: "لوحة التحكم", totalProjects: "إجمالي المشاريع", totalRuns: "تشغيلات الاختبار", passed: "اختبارات ناجحة", failed: "اختبارات فاشلة", critical: "عيوب حرجة",
    notImplemented: "تنفيذ الاختبارات غير مُنجَز بعد (مخطط للمرحلة 3)، لذلك هذا المقياس غير متاح. لا نعرض أي رقم وهمي.",
    recentProjects: "أحدث المشاريع", recentActivity: "آخر النشاطات", history: "سجل الاختبارات", health: "صحة المشاريع",
    noProjects: "لا توجد مشاريع بعد.", noActivity: "لا يوجد نشاط بعد.", noHistory: "لا توجد تشغيلات اختبار بعد. سيظهر السجل هنا عندما يصبح تنفيذ الاختبارات ممكناً.", noHealth: "صحة المشروع تتطلب نتائج اختبار وهي غير موجودة بعد.", createFirst: "أنشئ أول مشروع",
  },
  projects: { title: "المشاريع", searchPlaceholder: "ابحث بالاسم", empty: "لا توجد مشاريع مطابقة.", name: "اسم المشروع", description: "الوصف", created: "تاريخ الإنشاء", updated: "آخر تحديث", new: "مشروع جديد", createdToast: "تم إنشاء المشروع.", savedToast: "تم حفظ المشروع.", deletedToast: "تم حذف المشروع.", confirmDelete: "حذف هذا المشروع؟ لا يمكن التراجع.", nameTaken: "يوجد مشروع بهذا الاسم مسبقاً.", total: "الإجمالي {n}" },
  detail: {
    stack: "التقنيات المستخدمة", stackNone: "لم يُحلَّل بعد. تحليل المشاريع مخطط للمرحلة 2.", versions: "الإصدارات وأرشيف المصدر", versionsNone: "لم يُرفع أي مصدر بعد. الرفع الآمن لملفات ZIP مخطط للمرحلة 2.",
    runs: "تشغيلات الاختبار", runsNone: "لا توجد تشغيلات. تنفيذ الاختبارات مخطط للمرحلة 3.", defects: "العيوب", defectsNone: "لا توجد عيوب مسجلة. إدارة العيوب مخططة للمرحلة 6.", reports: "التقارير", reportsNone: "لا توجد تقارير. توليد التقارير مخطط للمرحلة 7.",
  },
  coming: { title: "غير مُنجَز بعد", body: "هذه الميزة مخططة للمرحلة {n} من خارطة الطريق. تظهر هنا لتوضيح اتجاه المنتج، لكن لا شيء في هذه الصفحة يعمل بعد.", back: "العودة إلى لوحة التحكم" },
  settings: { title: "الإعدادات", account: "الحساب", role: "الدور", appearance: "المظهر", aboutTitle: "عن هذا الإصدار", about: "المرحلة 1: إدارة المشاريع والمصادقة وسجل التدقيق وهيكل لوحة التحكم. الرفع والتحليل وتنفيذ الاختبارات غير مُنجَزة بعد." },
  activity: { "project.create": "تم إنشاء مشروع", "project.update": "تم تحديث مشروع", "project.delete": "تم حذف مشروع", "auth.login.success": "تسجيل دخول", "auth.logout": "تسجيل خروج", "auth.register": "تم إنشاء حساب", "access.not_found": "محاولة وصول إلى مشروع غير موجود" },
};

export const dictionaries: Record<Locale, Dict> = { en, ar };
export function fmt(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
}
