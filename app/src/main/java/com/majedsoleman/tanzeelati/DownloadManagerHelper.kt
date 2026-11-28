package com.majedsoleman.tanzeelati

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Environment
import java.io.File
import java.util.Locale

data class DownloadProgress(
    val id: Long,
    val status: Int,
    val downloadedBytes: Long,
    val totalBytes: Long,
    val reason: Int,
    val localUri: String?
) {
    /** النسبة من 0 إلى 100، أو -1 إذا كان الحجم غير معروف بعد. */
    val percent: Int
        get() = if (totalBytes > 0) {
            ((downloadedBytes * 100) / totalBytes).toInt().coerceIn(0, 100)
        } else -1
}

class DownloadManagerHelper(context: Context) {

    private val appContext = context.applicationContext
    private val dm = appContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    companion object {
        const val SUB_DIR = "Tanzeelati"
        private val invalidChars = Regex("""[\\/:*?"<>|]""")
    }

    /** اسم الملف من الرابط، أو اسم احتياطي إذا لم يوجد اسم مناسب. */
    fun fileNameFromUrl(url: String): String {
        val raw = try {
            Uri.parse(url).lastPathSegment
        } catch (e: Exception) {
            null
        }
        val decoded = raw?.let { Uri.decode(it) }?.replace(invalidChars, "_")?.trim().orEmpty()
        val ext = decoded.substringAfterLast('.', "").lowercase(Locale.ROOT)
        return if (decoded.isNotEmpty() && ext in PlatformDetector.videoExtensions) {
            decoded
        } else {
            "video_${System.currentTimeMillis()}.mp4"
        }
    }

    fun targetFile(fileName: String): File =
        File(
            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
            "$SUB_DIR/$fileName"
        )

    /** هل نزّلنا ملفاً بنفس الاسم من قبل؟ */
    fun alreadyDownloaded(fileName: String): Boolean = targetFile(fileName).exists()

    /** إذا كان نفس الرابط قيد التنزيل الآن، يرجع رقم التنزيل. */
    fun findActiveDownload(url: String): Long? {
        val query = DownloadManager.Query().setFilterByStatus(
            DownloadManager.STATUS_PENDING or
                DownloadManager.STATUS_RUNNING or
                DownloadManager.STATUS_PAUSED
        )
        dm.query(query)?.use { c ->
            val idCol = c.getColumnIndex(DownloadManager.COLUMN_ID)
            val uriCol = c.getColumnIndex(DownloadManager.COLUMN_URI)
            while (c.moveToNext()) {
                if (c.getString(uriCol) == url) return c.getLong(idCol)
            }
        }
        return null
    }

    /** اسم ملف آمن من عنوان المنشور. */
    fun safeName(title: String, ext: String): String {
        val base = title.replace(invalidChars, "_").replace(Regex("\\s+"), " ").trim().take(80)
            .ifEmpty { "video" }
        return "$base.$ext"
    }

    private fun mimeFor(fileName: String): String =
        when (fileName.substringAfterLast('.', "").lowercase(Locale.ROOT)) {
            "m4a" -> "audio/mp4"
            "mp3" -> "audio/mpeg"
            "opus", "ogg" -> "audio/ogg"
            "webm" -> "video/webm"
            "mov" -> "video/quicktime"
            "m4v" -> "video/x-m4v"
            "3gp" -> "video/3gpp"
            else -> "video/mp4"
        }

    /** يبدأ التنزيل ويرجع رقمه. الملف يُحفظ في Downloads/Tanzeelati. */
    fun enqueue(url: String, fileName: String, headers: Map<String, String> = emptyMap()): Long {
        val request = DownloadManager.Request(Uri.parse(url))
            .setTitle(fileName)
            .setDescription(appContext.getString(R.string.app_name))
            .setMimeType(mimeFor(fileName))
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setAllowedOverMetered(true)
            .setAllowedOverRoaming(true)
            .setDestinationInExternalPublicDir(
                Environment.DIRECTORY_DOWNLOADS,
                "$SUB_DIR/$fileName"
            )
        headers.forEach { (k, v) -> request.addRequestHeader(k, v) }
        return dm.enqueue(request)
    }

    fun queryProgress(id: Long): DownloadProgress? {
        dm.query(DownloadManager.Query().setFilterById(id))?.use { c ->
            if (!c.moveToFirst()) return null
            return DownloadProgress(
                id = id,
                status = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS)),
                downloadedBytes = c.getLong(
                    c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
                ),
                totalBytes = c.getLong(
                    c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
                ),
                reason = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)),
                localUri = c.getString(c.getColumnIndexOrThrow(DownloadManager.COLUMN_LOCAL_URI))
            )
        }
        return null
    }

    fun cancel(id: Long) {
        dm.remove(id)
    }

    /** رسالة عربية واضحة حسب حالة التنزيل. */
    fun statusMessage(p: DownloadProgress): String = when (p.status) {
        DownloadManager.STATUS_PENDING -> "في الانتظار..."
        DownloadManager.STATUS_RUNNING -> "جارٍ التنزيل..."
        DownloadManager.STATUS_SUCCESSFUL -> "اكتمل التنزيل بنجاح"
        DownloadManager.STATUS_PAUSED -> when (p.reason) {
            DownloadManager.PAUSED_WAITING_FOR_NETWORK,
            DownloadManager.PAUSED_WAITING_TO_RETRY -> "انقطع الاتصال، سيستأنف التنزيل تلقائياً عند عودة الإنترنت"
            DownloadManager.PAUSED_QUEUED_FOR_WIFI -> "بانتظار الاتصال بشبكة Wi-Fi"
            else -> "التنزيل متوقف مؤقتاً"
        }
        DownloadManager.STATUS_FAILED -> failureMessage(p.reason)
        else -> "حالة غير معروفة"
    }

    private fun failureMessage(reason: Int): String = when (reason) {
        DownloadManager.ERROR_INSUFFICIENT_SPACE -> "فشل التنزيل: لا توجد مساحة كافية على الجهاز"
        DownloadManager.ERROR_DEVICE_NOT_FOUND -> "فشل التنزيل: وحدة التخزين غير متاحة"
        DownloadManager.ERROR_FILE_ALREADY_EXISTS -> "فشل التنزيل: الملف موجود مسبقاً"
        DownloadManager.ERROR_FILE_ERROR -> "فشل التنزيل: خطأ في حفظ الملف"
        DownloadManager.ERROR_HTTP_DATA_ERROR,
        DownloadManager.ERROR_CANNOT_RESUME -> "فشل التنزيل: انقطع الاتصال أثناء النقل"
        DownloadManager.ERROR_TOO_MANY_REDIRECTS -> "فشل التنزيل: الرابط يعيد التوجيه كثيراً"
        401, 403 -> "فشل التنزيل: الوصول إلى الملف غير مسموح"
        404 -> "فشل التنزيل: الملف غير موجود"
        else -> "فشل التنزيل (رمز $reason)"
    }
}
