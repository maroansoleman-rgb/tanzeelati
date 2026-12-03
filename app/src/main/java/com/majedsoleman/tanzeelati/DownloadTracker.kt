package com.majedsoleman.tanzeelati

import android.net.Uri
import kotlinx.coroutines.flow.MutableStateFlow

enum class Phase {
    PREPARING, DOWNLOADING, PROCESSING, DONE, FAILED, CANCELLED;

    val isTerminal: Boolean get() = this == DONE || this == FAILED || this == CANCELLED
}

data class DownloadUiState(
    val jobId: Int,
    val phase: Phase,
    /** من 0 إلى 100، أو -1 إذا كانت الحالة غير محددة (تجهيز / معالجة). */
    val percent: Int,
    val message: String,
    val title: String = "",
    val uri: Uri? = null,
    val isAudio: Boolean = false,
    val isImage: Boolean = false,
    /** إذا فشل التنزيل نفتح المتصفح الداخلي بهذا الرابط كخطة بديلة. */
    val browserUrl: String? = null
)

/** حالة آخر تنزيل، تقرأها الشاشة الرئيسية لعرض التقدم حتى لو بدأ التنزيل من المشاركة. */
object DownloadTracker {
    val state = MutableStateFlow<DownloadUiState?>(null)
}
