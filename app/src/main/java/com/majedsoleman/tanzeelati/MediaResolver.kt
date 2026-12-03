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
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

enum class DownloadOption { AUDIO_FAST, AUDIO_MP3, VIDEO_480, VIDEO_720, IMAGE, ALL }

enum class MediaKind { VIDEO, AUDIO, IMAGE }

data class SavedMedia(
    val uri: Uri,
    val displayName: String,
    val kind: MediaKind,
    /** رسالة جاهزة تصف ما تم حفظه (مثلاً عند اختيار «الكل») */
    val summary: String? = null
) {
    val isAudio: Boolean get() = kind == MediaKind.AUDIO
    val isImage: Boolean get() = kind == MediaKind.IMAGE
}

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

    /** سبب فشل تحديث yt-dlp إن حصل (يظهر في رسالة الخطأ لتسهيل التشخيص). */
    @Volatile
    var updateError: String? = null

    private suspend fun awaitReady() {
        repeat(40) {
            if (ready) return@repeat
            if (initError != null) return@repeat
            delay(500)
        }
        if (!ready) {
            throw ResolveException(
"المستخرج لم يجهز بعد، حاول مرة أخرى بعد لحظات"
            )
        }
        // ننتظر انتهاء تحديث yt-dlp (حتى 15 ثانية) كي لا يتعارض مع التنزيل
        repeat(30) {
            if (!updating) return
            delay(500)
        }
    }

    // ---------- الإلغاء ----------

    private val cancelled = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()

    fun markCancelled(processId: String) {
        cancelled.add(processId)
    }

    private fun checkCancelled(processId: String) {
        if (cancelled.contains(processId)) throw ResolveException("تم إلغاء التنزيل")
    }

    private val retriedAfterUpdate = java.util.concurrent.atomic.AtomicBoolean(false)

    private fun isBlockedError(e: Throwable): Boolean {
        val m = e.message.orEmpty().lowercase(Locale.ROOT)
        return m.contains("login required") || m.contains("not available") ||
            m.contains("rate-limit") || m.contains("unable to extract") ||
            m.contains("sign in")
    }

    private fun isNoVideo(e: Throwable): Boolean =
        e.message.orEmpty().contains("no video in this post", ignoreCase = true)

    /**
     * نقطة الدخول: صورة، فيديو، صوت، أو الكل.
     * إذا لم يكن في المنشور فيديو (منشور صور) نحفظ الصورة تلقائياً بدل الفشل.
     */
    suspend fun download(
        context: Context,
        pageUrl: String,
        option: DownloadOption,
        processId: String,
        onProgress: (Int) -> Unit,
        onTitle: (String) -> Unit = {}
    ): SavedMedia {
        cancelled.remove(processId)
        val effective =
            if (PlatformDetector.detect(pageUrl) == Platform.DIRECT_IMAGE) DownloadOption.IMAGE else option
        try {
            return when (effective) {
                DownloadOption.IMAGE ->
                    downloadImage(context, pageUrl, processId, onProgress, onTitle)
                DownloadOption.ALL ->
                    downloadAll(context, pageUrl, processId, onProgress, onTitle)
                else -> try {
                    downloadWithYtDlp(context, pageUrl, effective, processId, onProgress, onTitle)
                } catch (e: Exception) {
                    if (isNoVideo(e) && !cancelled.contains(processId)) {
                        val img = try {
                            downloadImage(context, pageUrl, processId, onProgress, onTitle)
                        } catch (e2: Exception) {
                            throw ResolveException("لا يوجد فيديو في هذا المنشور، وتعذر جلب صورة منه أيضاً")
                        }
                        img.copy(summary = "لا يوجد فيديو في المنشور، فتم حفظ الصورة في Pictures/Tanzeelati")
                    } else {
                        throw e
                    }
                }
            }
        } finally {
            cancelled.remove(processId)
        }
    }

    /** صورة + فيديو + صوت MP3، ونكمل ما أمكن حتى لو فشلت خطوة منها. */
    private suspend fun downloadAll(
        context: Context,
        pageUrl: String,
        processId: String,
        onProgress: (Int) -> Unit,
        onTitle: (String) -> Unit
    ): SavedMedia {
        val steps = listOf(DownloadOption.IMAGE, DownloadOption.VIDEO_720, DownloadOption.AUDIO_MP3)
        val saved = mutableListOf<SavedMedia>()
        var lastError: Exception? = null
        steps.forEachIndexed { i, step ->
            checkCancelled(processId)
            val stepProgress: (Int) -> Unit = { pct ->
                if (pct < 0) onProgress(-1)
                else onProgress(((i * 100 + pct) / steps.size).coerceIn(0, 100))
            }
            try {
                saved += if (step == DownloadOption.IMAGE) {
                    downloadImage(context, pageUrl, processId, stepProgress, onTitle)
                } else {
                    downloadWithYtDlp(context, pageUrl, step, processId, stepProgress, onTitle)
                }
            } catch (e: Exception) {
                checkCancelled(processId)
                if (!isNoVideo(e)) lastError = e
            }
        }
        if (saved.isEmpty()) {
            throw lastError ?: ResolveException("لم يتم العثور على شيء لتنزيله في هذا الرابط")
        }
        val names = saved.map {
            when (it.kind) {
                MediaKind.IMAGE -> "صورة"
                MediaKind.VIDEO -> "فيديو"
                MediaKind.AUDIO -> "صوت"
            }
        }
        val primary = saved.firstOrNull { it.kind == MediaKind.VIDEO } ?: saved.first()
        return primary.copy(summary = "تم حفظ: ${names.joinToString("، ")} (داخل مجلدات Tanzeelati)")
    }

    // ---------- الصور ----------

    private const val MAX_IMAGE_BYTES = 30L * 1024 * 1024
    private const val FETCH_UA =
        "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)"
    private const val IMAGE_UA =
        "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36"

    private val ogImageRegexes = listOf(
        Regex(
            """<meta[^>]+(?:property|name)\s*=\s*["'](?:og:image(?::secure_url)?|twitter:image)["'][^>]*?content\s*=\s*["']([^"']+)["']""",
            RegexOption.IGNORE_CASE
        ),
        Regex(
            """<meta[^>]+content\s*=\s*["']([^"']+)["'][^>]*?(?:property|name)\s*=\s*["'](?:og:image(?::secure_url)?|twitter:image)["']""",
            RegexOption.IGNORE_CASE
        )
    )

    private fun decodeHtml(s: String): String = s
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&#x2F;", "/")
        .replace("&#064;", "@")

    /** يقرأ بداية صفحة المنشور ويستخرج رابط الصورة الرئيسية من وسوم og:image. */
    private fun findPageImage(pageUrl: String): String? {
        val conn = (URL(pageUrl).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000
            readTimeout = 20000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", FETCH_UA)
            setRequestProperty("Accept", "text/html,application/xhtml+xml")
            setRequestProperty("Accept-Language", "en-US,en;q=0.9")
        }
        try {
            if (conn.responseCode !in 200..299) return null
            val out = ByteArrayOutputStream()
            conn.inputStream.use { input ->
                val buf = ByteArray(8192)
                while (out.size() < 700_000) {
                    val n = input.read(buf)
                    if (n < 0) break
                    out.write(buf, 0, n)
                }
            }
            val html = out.toString("UTF-8")
            for (rx in ogImageRegexes) {
                val raw = rx.find(html)?.groupValues?.get(1) ?: continue
                val url = decodeHtml(raw).trim()
                if (PlatformDetector.isSafeUrl(url)) return url
            }
            return null
        } catch (e: Exception) {
            return null
        } finally {
            conn.disconnect()
        }
    }

    private fun fetchImageToFile(url: String, dir: File, onProgress: (Int) -> Unit): File {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15000
            readTimeout = 30000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", IMAGE_UA)
        }
        try {
            if (conn.responseCode !in 200..299) {
                throw ResolveException("تعذر تنزيل الصورة (رمز ${conn.responseCode})")
            }
            val type = conn.contentType?.substringBefore(';')?.trim()?.lowercase(Locale.ROOT).orEmpty()
            if (!type.startsWith("image/")) throw ResolveException("الرابط لا يشير إلى صورة")
            val ext = when {
                type.contains("png") -> "png"
                type.contains("webp") -> "webp"
                type.contains("gif") -> "gif"
                else -> "jpg"
            }
            val file = File(dir, "image_${System.currentTimeMillis()}.$ext")
            val total = conn.contentLengthLong
            var read = 0L
            conn.inputStream.use { input ->
                file.outputStream().use { out ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        read += n
                        if (read > MAX_IMAGE_BYTES) throw ResolveException("الصورة كبيرة جداً")
                        if (total > 0) onProgress(((read * 100) / total).toInt().coerceIn(0, 100))
                    }
                }
            }
            if (file.length() == 0L) throw ResolveException("الصورة فارغة")
            return file
        } finally {
            conn.disconnect()
        }
    }

    private suspend fun downloadImage(
        context: Context,
        pageUrl: String,
        processId: String,
        onProgress: (Int) -> Unit,
        onTitle: (String) -> Unit
    ): SavedMedia = withContext(Dispatchers.IO) {
        checkCancelled(processId)
        onProgress(-1)
        val imageUrl = if (PlatformDetector.isDirectImageUrl(pageUrl)) {
            pageUrl
        } else {
            findPageImage(pageUrl) ?: throw ResolveException(
                "لم أجد صورة في هذا الرابط. قد تمنع المنصة الوصول بدون تسجيل دخول"
            )
        }
        checkCancelled(processId)
        val root = File(context.cacheDir, "dl_tmp").apply { mkdirs() }
        val tmpDir = File(root, "$processId-img").apply {
            deleteRecursively()
            mkdirs()
        }
        try {
            val file = fetchImageToFile(imageUrl, tmpDir, onProgress)
            checkCancelled(processId)
            onTitle(file.name.substringBeforeLast('.'))
            onProgress(-1)
            val uri = saveToPublic(context, file, MediaKind.IMAGE)
            SavedMedia(uri, file.name, MediaKind.IMAGE)
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    /**
     * ينزّل الفيديو/الصوت عبر yt-dlp (مع الدمج بـ ffmpeg عند الحاجة)
     * ثم يحفظه في Movies/Tanzeelati أو Music/Tanzeelati ويرجع رابطاً لفتحه.
     *
     * onProgress: نسبة إجمالية من 0 إلى 100، أو -1 أثناء الدمج/الحفظ (غير محدد).
     */
    /**
     * المسار الكامل: yt-dlp أولاً، وإذا فشل (حظر/429/تسجيل دخول...) نلتقط رابط الفيديو
     * بمتصفح مخفي ونعطيه لنفس المحرك، فتبقى الصيغة والدقة كما اختارها المستخدم.
     */
    private suspend fun downloadWithYtDlp(
        context: Context,
        pageUrl: String,
        option: DownloadOption,
        processId: String,
        onProgress: (Int) -> Unit,
        onTitle: (String) -> Unit = {}
    ): SavedMedia {
        try {
            return ytDlpRun(context, pageUrl, option, processId, onProgress, onTitle)
        } catch (e: Exception) {
            if (e is kotlinx.coroutines.CancellationException) throw e
            checkCancelled(processId)
            if (isNoVideo(e)) throw e
            onProgress(-1)
            val cap = MediaCapture.capture(context, pageUrl) ?: throw e
            checkCancelled(processId)
            val headers = buildMap {
                put("Referer", cap.referer)
                cap.cookie?.let { put("Cookie", it) }
            }
            return ytDlpRun(context, cap.url, option, processId, onProgress, onTitle, headers)
        }
    }

    private suspend fun ytDlpRun(
        context: Context,
        pageUrl: String,
        option: DownloadOption,
        processId: String,
        onProgress: (Int) -> Unit,
        onTitle: (String) -> Unit = {},
        headers: Map<String, String> = emptyMap()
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
                addOption("--user-agent", IMAGE_UA)
                addOption("--extractor-retries", "3")
                addOption("--retries", "5")
                addOption("--socket-timeout", "20")
                headers.forEach { (k, v) -> addOption("--add-header", "$k:$v") }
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
                    DownloadOption.IMAGE, DownloadOption.ALL -> Unit
                }
            }

            // yt-dlp يعطي نسبة لكل ملف على حدة (فيديو ثم صوت)، فندمجها في نسبة واحدة متصاعدة.
            var expectedStreams = if (isAudio) 1 else 2
            var streamIndex = 0
            var lastPercent = -2
            var titleSent = false

            val onLine: (Float, Long, String) -> Unit = { progress, _, line ->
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

            try {
                YoutubeDL.getInstance().execute(request, processId, onLine)
            } catch (e: Exception) {
                checkCancelled(processId)
                if (!isBlockedError(e) || retriedAfterUpdate.getAndSet(true)) throw e
                // قد يكون المستخرج قديماً: نحدّثه مرة واحدة ونعيد المحاولة
                try {
                    YoutubeDL.getInstance().updateYoutubeDL(
                        context, YoutubeDL.UpdateChannel.NIGHTLY
                    )
                } catch (_: Throwable) {
                }
                streamIndex = 0
                lastPercent = -2
                YoutubeDL.getInstance().execute(request, processId, onLine)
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
            val kind = if (isAudio) MediaKind.AUDIO else MediaKind.VIDEO
            val uri = saveToPublic(context, file, kind)
            SavedMedia(uri, file.name, kind)
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    /** رسالة مبسطة للمستخدم بدون أي نص تقني من المستخرج. */
    fun friendlyError(e: Throwable): String {
        if (e is ResolveException) {
            val m = e.message.orEmpty()
            // رسائلنا نحن مكتوبة بلغة واضحة؛ أما ما فيه تفاصيل تقنية فنستبدله
            if (m.isNotBlank() && !m.contains("ERROR", ignoreCase = true) &&
                !m.contains("http", ignoreCase = true) && m.length < 120
            ) return m
        }
        return "لم نتمكن من تنزيل هذا الفيديو الآن. افتح الصفحة التي ستظهر وشغّل الفيديو، أو أعد المحاولة بعد قليل."
    }

    private fun mimeFor(file: File, kind: MediaKind): String =
        when (file.extension.lowercase(Locale.ROOT)) {
            "mp3" -> "audio/mpeg"
            "m4a" -> "audio/mp4"
            "opus", "ogg" -> "audio/ogg"
            "webm" -> if (kind == MediaKind.AUDIO) "audio/webm" else "video/webm"
            "mkv" -> "video/x-matroska"
            "jpg", "jpeg" -> "image/jpeg"
            "png" -> "image/png"
            "webp" -> "image/webp"
            "gif" -> "image/gif"
            else -> when (kind) {
                MediaKind.AUDIO -> "audio/mp4"
                MediaKind.IMAGE -> "image/jpeg"
                MediaKind.VIDEO -> "video/mp4"
            }
        }

    internal fun saveToPublic(context: Context, file: File, kind: MediaKind): Uri {
        val mime = mimeFor(file, kind)
        val collection = when (kind) {
            MediaKind.AUDIO -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
            MediaKind.IMAGE -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            MediaKind.VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
        }
        val publicDirName = when (kind) {
            MediaKind.AUDIO -> Environment.DIRECTORY_MUSIC
            MediaKind.IMAGE -> Environment.DIRECTORY_PICTURES
            MediaKind.VIDEO -> Environment.DIRECTORY_MOVIES
        }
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
