package com.majedsoleman.tanzeelati

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.text.format.Formatter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.text.DateFormat
import java.util.Date
import java.util.Locale

data class VideoItem(
    val id: Long,
    val title: String,
    val sizeBytes: Long,
    val dateMillis: Long,
    val status: Int,
    val reason: Int,
    val sourceUrl: String?
) {
    val isSuccessful: Boolean get() = status == DownloadManager.STATUS_SUCCESSFUL
    val isFailed: Boolean get() = status == DownloadManager.STATUS_FAILED
    val isInProgress: Boolean
        get() = status == DownloadManager.STATUS_PENDING ||
            status == DownloadManager.STATUS_RUNNING ||
            status == DownloadManager.STATUS_PAUSED
}

class VideoRepository(context: Context) {

    private val appContext = context.applicationContext
    private val dm = appContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    /** كل تنزيلات التطبيق، الأحدث أولاً. */
    suspend fun listVideos(): List<VideoItem> = withContext(Dispatchers.IO) {
        val items = mutableListOf<VideoItem>()
        dm.query(DownloadManager.Query())?.use { c ->
            val idCol = c.getColumnIndexOrThrow(DownloadManager.COLUMN_ID)
            val titleCol = c.getColumnIndexOrThrow(DownloadManager.COLUMN_TITLE)
            val sizeCol = c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
            val dateCol = c.getColumnIndexOrThrow(DownloadManager.COLUMN_LAST_MODIFIED_TIMESTAMP)
            val statusCol = c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)
            val reasonCol = c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)
            val uriCol = c.getColumnIndexOrThrow(DownloadManager.COLUMN_URI)
            while (c.moveToNext()) {
                items.add(
                    VideoItem(
                        id = c.getLong(idCol),
                        title = c.getString(titleCol) ?: "video",
                        sizeBytes = c.getLong(sizeCol),
                        dateMillis = c.getLong(dateCol),
                        status = c.getInt(statusCol),
                        reason = c.getInt(reasonCol),
                        sourceUrl = c.getString(uriCol)
                    )
                )
            }
        }
        items.sortedByDescending { it.dateMillis }
    }

    /** هل نزّلنا هذا الرابط بنجاح من قبل؟ (لمنع التكرار) */
    suspend fun findCompletedByUrl(url: String): VideoItem? =
        listVideos().firstOrNull { it.isSuccessful && it.sourceUrl == url }

    /** يحذف التنزيل والملف معاً. يرجع true عند النجاح. */
    suspend fun delete(id: Long): Boolean = withContext(Dispatchers.IO) {
        dm.remove(id) > 0
    }

    /** رابط content:// آمن للفتح أو المشاركة، أو null إذا الملف غير متاح. */
    fun contentUriFor(id: Long): Uri? = try {
        dm.getUriForDownloadedFile(id)
    } catch (e: Exception) {
        null
    }

    fun formatSize(bytes: Long): String =
        if (bytes > 0) Formatter.formatShortFileSize(appContext, bytes) else "—"

    fun formatDate(millis: Long): String =
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, Locale.getDefault())
            .format(Date(millis))

    /** حالة قصيرة بالعربي لعرضها في القائمة. */
    fun statusLabel(item: VideoItem): String = when {
        item.isSuccessful -> "مكتمل"
        item.isFailed -> "فشل"
        item.status == DownloadManager.STATUS_PAUSED -> "متوقف مؤقتاً"
        item.status == DownloadManager.STATUS_PENDING -> "في الانتظار"
        else -> "جارٍ التنزيل"
    }
}
