package com.majedsoleman.tanzeelati

import android.content.Context

/** إعدادات بسيطة محفوظة على الجهاز فقط. */
object Prefs {
    private const val NAME = "tanzeelati_prefs"
    private const val KEY_OPTION = "last_option"
    private const val KEY_LAST_CHECK = "last_update_check"
    private const val KEY_ASK_FORMAT = "ask_format_on_share"
    private const val DAY_MS = 24L * 60 * 60 * 1000

    private fun sp(context: Context) =
        context.applicationContext.getSharedPreferences(NAME, Context.MODE_PRIVATE)

    /** آخر صيغة اخترتها، وتُستخدم عند التنزيل السريع من المشاركة. */
    fun defaultOption(context: Context): DownloadOption =
        sp(context).getString(KEY_OPTION, null)
            ?.let { runCatching { DownloadOption.valueOf(it) }.getOrNull() }
            ?: DownloadOption.VIDEO_720

    fun setDefaultOption(context: Context, option: DownloadOption) {
        sp(context).edit().putString(KEY_OPTION, option.name).apply()
    }

    /** عند المشاركة: هل نسأل عن الصيغة (ورقة صغيرة فوق التطبيق الحالي) أم نبدأ مباشرة؟ */
    fun askFormatOnShare(context: Context): Boolean =
        sp(context).getBoolean(KEY_ASK_FORMAT, true)

    fun setAskFormatOnShare(context: Context, value: Boolean) {
        sp(context).edit().putBoolean(KEY_ASK_FORMAT, value).apply()
    }

    /** نبحث تلقائياً عن تحديث مرة كل 24 ساعة فقط. */
    fun shouldAutoCheck(context: Context): Boolean =
        System.currentTimeMillis() - sp(context).getLong(KEY_LAST_CHECK, 0L) > DAY_MS

    fun markChecked(context: Context) {
        sp(context).edit().putLong(KEY_LAST_CHECK, System.currentTimeMillis()).apply()
    }
}
