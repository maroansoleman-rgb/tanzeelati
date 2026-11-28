package com.majedsoleman.tanzeelati

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.io.File
import java.util.Locale

enum class DownloadOption { AUDIO_FAST, AUDIO_MP3, VIDEO_480, VIDEO_720 }

data class SavedMedia(val uri: Uri, val displayName: String, val isAudio: Boolean)

class ResolveException(message: String) : Exception(message)

object MediaResolver {

    @Volatile
    var ready = false

    /** يكون true أثناء تحديث yt-dlp في الخلفية. */
    @Volatile
    var updating = false

    /** سبب فشل التهيئة إن حصل، ليظهر للمستخدم بدل رسالة عامة. */
    @Volatile
    var initError: String? = null

    private suspend fun awaitReady() {
        repeat(40) {
            if (ready) return@repeat
            if (initError != null) return@repeat
            delay(500)
        }
        if (!ready) {
            val err = initError
            throw ResolveException(
                if (err != null) "تعذر تشغيل المستخرج: ${err.take(120)}"
                else "المستخرج لم يجهز بعد، حاول مرة أخرى بعد لحظات"
            )
        }
        // ننتظر انتهاء تحديث yt-dlp (حتى 15 ثانية) كي لا يتعارض مع التنزيل
        repeat(30) {
            if (!updating) return
            delay(500)
        }
    }

    /**
     * ينزّل الفيديو/الصوت عبر yt-dlp (مع الدمج بـ ffmpeg عند الحاجة)
     * ثم يحفظه في Movies/Tanzeelati أو Music/Tanzeelati ويرجع رابطاً لفتحه.
     *
     * onProgress: نسبة إجمالية من 0 إلى 100، أو -1 أثناء الدمج/الحفظ (غير محدد).
     */
    suspend fun download(
        context: Context,
        pageUrl: String,
        option: DownloadOption,
        processId: String,
        onProgress: (Int) -> Unit,
        onTitle: (String) -> Unit = {}
    ): SavedMedia = withContext(Dispatchers.IO) {
        awaitReady()
        val root = File(context.cacheDir, "dl_tmp").apply { mkdirs() }
        val tmpDir = File(root, processId).apply {
            deleteRecursively()
            mkdirs()
        }
        try {
            val isAudio = option == DownloadOption.AUDIO_FAST || option == DownloadOption.AUDIO_MP3
            val request = YoutubeDLRequest(pageUrl).apply {
                addOption("--no-playlist")
                addOption("--newline")
                addOption("--windows-filenames")
                addOption("-o", "${tmpDir.absolutePath}/%(title).80s [%(id)s].%(ext)s")
                when (option) {
                    DownloadOption.VIDEO_480, DownloadOption.VIDEO_720 -> {
                        val h = if (option == DownloadOption.VIDEO_480) 480 else 720
                        addOption("-f", "bv*[height<=$h]+ba/b[height<=$h]/bv*+ba/b")
                        addOption("-S", "vcodec:h264,res,acodec:aac")
                        addOption("--merge-output-format", "mp4")
                    }
                    DownloadOption.AUDIO_FAST -> {
                        addOption("-f", "ba[ext=m4a]/ba/b")
                    }
                    DownloadOption.AUDIO_MP3 -> {
                        addOption("-f", "ba/b")
                        addOption("-x")
                        addOption("--audio-format", "mp3")
                        addOption("--audio-quality", "0")
                    }
                }
            }

            // yt-dlp يعطي نسبة لكل ملف على حدة (فيديو ثم صوت)، فندمجها في نسبة واحدة متصاعدة.
            var expectedStreams = if (isAudio) 1 else 2
            var streamIndex = 0
            var lastPercent = -2
            var titleSent = false

            YoutubeDL.getInstance().execute(request, processId) { progress, _, line ->
                when {
                    line.contains("format(s):") -> {
                        val formats = line.substringAfter("format(s):").trim()
                        expectedStreams = if (formats.contains('+')) formats.split('+').size else 1
                    }
                    line.contains("Destination:") -> {
                        streamIndex++
                        if (!titleSent) {
                            val name = line.substringAfter("Destination:").trim()
                                .substringAfterLast('/')
                                .substringBeforeLast(" [")
                            if (name.isNotBlank()) {
                                titleSent = true
                                onTitle(name)
                            }
                        }
                    }
                    line.contains("[Merger]") ||
                        line.contains("[ExtractAudio]") ||
                        line.contains("[VideoConvertor]") -> {
                        if (lastPercent != -1) {
                            lastPercent = -1
                            onProgress(-1)
                        }
                    }
                }
                // progress يساوي -1 في كل سطر ليس فيه نسبة، فنتجاهله بدل أن يصفّر الشريط
                if (progress >= 0f && lastPercent != -1) {
                    val hasPost = expectedStreams > 1 || option == DownloadOption.AUDIO_MP3
                    val scale = if (hasPost) 0.95f else 1f
                    val done = (streamIndex.coerceAtLeast(1) - 1) * 100f + progress
                    val overall = ((done / expectedStreams) * scale).toInt().coerceIn(0, 100)
                    if (overall > lastPercent) {
                        lastPercent = overall
                        onProgress(overall)
                    }
                }
            }

            val file = tmpDir.listFiles()
                ?.filter {
                    it.isFile && !it.name.endsWith(".part") && !it.name.endsWith(".ytdl") &&
                        // ملفات المسارات الجزئية قبل الدمج (مثل .f137.mp4) لا تُحفظ
                        !Regex("""\.f\d+\.""").containsMatchIn(it.name)
                }
                ?.maxByOrNull { it.length() }
                ?: throw ResolveException("لم يتم إنشاء ملف. قد يكون الرابط خاصاً أو غير مدعوم")

            onProgress(-1)
            val uri = saveToPublic(context, file, isAudio)
            SavedMedia(uri, file.name, isAudio)
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    /** رسالة خطأ مختصرة وواضحة للمستخدم. */
    fun friendlyError(e: Throwable): String {
        if (e is ResolveException) return e.message ?: "تعذر تجهيز الرابط"
        val msg = e.message.orEmpty()
        val lower = msg.lowercase(Locale.ROOT)
        if (lower.contains("login required") ||
            lower.contains("requested content is not available") ||
            lower.contains("rate-limit")
        ) {
            return "المنصة رفضت الطلب بدون تسجيل دخول (قيد من المنصة نفسها). جرّب رابطاً آخر، أو بدّل الشبكة، أو أعد المحاولة بعد قليل."
        }
        val reason = msg.lines()
            .lastOrNull { it.contains("ERROR", ignoreCase = true) }
            ?.take(160)
            ?: msg.take(160)
        return "تعذر التنزيل. $reason"
    }

    private fun mimeFor(file: File, isAudio: Boolean): String =
        when (file.extension.lowercase(Locale.ROOT)) {
            "mp3" -> "audio/mpeg"
            "m4a" -> "audio/mp4"
            "opus", "ogg" -> "audio/ogg"
            "webm" -> if (isAudio) "audio/webm" else "video/webm"
            "mkv" -> "video/x-matroska"
            else -> if (isAudio) "audio/mp4" else "video/mp4"
        }

    private fun saveToPublic(context: Context, file: File, isAudio: Boolean): Uri {
        val mime = mimeFor(file, isAudio)
        val collection = if (isAudio) {
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        } else {
            MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        }
        val publicDirName = if (isAudio) Environment.DIRECTORY_MUSIC else Environment.DIRECTORY_MOVIES
        val resolver = context.contentResolver

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, file.name)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(
                    MediaStore.MediaColumns.RELATIVE_PATH,
                    "$publicDirName/${DownloadManagerHelper.SUB_DIR}"
                )
                put(MediaStore.MediaColumns.IS_PENDING, 1)
            }
            val uri = resolver.insert(collection, values)
                ?: throw ResolveException("تعذر حفظ الملف على الجهاز")
            resolver.openOutputStream(uri)?.use { out ->
                file.inputStream().use { it.copyTo(out) }
            } ?: throw ResolveException("تعذر حفظ الملف على الجهاز")
            resolver.update(
                uri,
                ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) },
                null, null
            )
            return uri
        } else {
            val dir = File(
                Environment.getExternalStoragePublicDirectory(publicDirName),
                DownloadManagerHelper.SUB_DIR
            ).apply { mkdirs() }
            val dest = File(dir, file.name)
            file.copyTo(dest, overwrite = true)
            val values = ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, dest.name)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.DATA, dest.absolutePath)
            }
            return resolver.insert(collection, values)
                ?: throw ResolveException("تعذر حفظ الملف على الجهاز")
        }
    }
}
