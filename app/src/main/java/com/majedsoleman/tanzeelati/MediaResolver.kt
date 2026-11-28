package com.majedsoleman.tanzeelati

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File

enum class DownloadOption { AUDIO_FAST, AUDIO_MP3, VIDEO_480, VIDEO_720 }

data class ResolvedMedia(
    val title: String,
    val directUrl: String,
    val ext: String,
    val headers: Map<String, String>,
    val isAudio: Boolean
)

class ResolveException(message: String) : Exception(message)

object MediaResolver {

    @Volatile
    var ready = false

    /** يجلب رابطاً مباشراً (فيديو أو صوت) يناسب الخيار، ليُنزَّل بعدها عبر DownloadManager. */
    suspend fun resolve(pageUrl: String, option: DownloadOption): ResolvedMedia =
        withContext(Dispatchers.IO) {
            if (!ready) throw ResolveException("المستخرج لم يجهز بعد، انتظر لحظات وحاول مرة أخرى")
            val request = YoutubeDLRequest(pageUrl).apply { addOption("--no-playlist") }
            val info = YoutubeDL.getInstance().getInfo(request)
            val title = info.title?.takeIf { it.isNotBlank() } ?: "video"
            // نستبعد روابط القوائم المقطّعة (m3u8/mpd) لأن DownloadManager ما بيدعمها
            val formats = info.formats.orEmpty().filter {
                val u = it.url
                !u.isNullOrBlank() && u.startsWith("http") &&
                    !u.contains(".m3u8") && !u.contains(".mpd")
            }

            if (option == DownloadOption.AUDIO_FAST) {
                val audio = formats
                    .filter { it.vcodec == "none" && !it.acodec.isNullOrBlank() && it.acodec != "none" }
                    .maxByOrNull { it.abr }
                    ?: throw ResolveException("لا يوجد مسار صوت متاح لهذا الرابط")
                return@withContext ResolvedMedia(
                    title, audio.url!!, audio.ext ?: "m4a", audio.httpHeaders.orEmpty(), true
                )
            }

            // فيديو متكامل (صورة + صوت) حتى يعمل مع DownloadManager بدون دمج
            val limit = if (option == DownloadOption.VIDEO_480) 480 else 720
            val progressive = formats.filter {
                it.vcodec != "none" && it.acodec != "none" &&
                    !it.vcodec.isNullOrBlank() && !it.acodec.isNullOrBlank()
            }
            val chosen = progressive.filter { it.height in 1..limit }.maxByOrNull { it.height }
                ?: progressive.minByOrNull { it.height }
                ?: info.url?.takeIf { it.isNotBlank() }?.let {
                    return@withContext ResolvedMedia(title, it, info.ext ?: "mp4", emptyMap(), false)
                }
                ?: throw ResolveException("لا توجد صيغة فيديو متاحة لهذا الرابط")

            ResolvedMedia(
                title, chosen.url!!, chosen.ext ?: "mp4", chosen.httpHeaders.orEmpty(), false
            )
        }

    /** تنزيل MP3 حقيقي بالتحويل عبر ffmpeg. يُحفظ في Music/Tanzeelati. */
    suspend fun downloadMp3(
        context: Context,
        pageUrl: String,
        onProgress: (Int) -> Unit
    ): String = withContext(Dispatchers.IO) {
        if (!ready) throw ResolveException("المستخرج لم يجهز بعد، انتظر لحظات وحاول مرة أخرى")
        val tmpDir = File(context.cacheDir, "mp3_tmp").apply {
            deleteRecursively()
            mkdirs()
        }
        val request = YoutubeDLRequest(pageUrl).apply {
            addOption("--no-playlist")
            addOption("-x")
            addOption("--audio-format", "mp3")
            addOption("--audio-quality", "0")
            addOption("-o", "${tmpDir.absolutePath}/%(title).80s.%(ext)s")
        }
        YoutubeDL.getInstance().execute(request) { progress, _, _ ->
            onProgress(progress.toInt().coerceIn(0, 100))
        }
        val mp3 = tmpDir.listFiles { f -> f.extension == "mp3" }?.firstOrNull()
            ?: throw ResolveException("فشل تحويل الملف إلى MP3")
        try {
            saveToMusic(context, mp3)
        } finally {
            tmpDir.deleteRecursively()
        }
        mp3.name
    }

    private fun saveToMusic(context: Context, file: File) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Audio.Media.DISPLAY_NAME, file.name)
                put(MediaStore.Audio.Media.MIME_TYPE, "audio/mpeg")
                put(MediaStore.Audio.Media.RELATIVE_PATH, "Music/${DownloadManagerHelper.SUB_DIR}")
            }
            val uri = context.contentResolver.insert(
                MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, values
            ) ?: throw ResolveException("تعذر حفظ الملف")
            context.contentResolver.openOutputStream(uri)?.use { out ->
                file.inputStream().use { it.copyTo(out) }
            }
        } else {
            val dir = File(
                Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_MUSIC),
                DownloadManagerHelper.SUB_DIR
            ).apply { mkdirs() }
            file.copyTo(File(dir, file.name), overwrite = true)
        }
    }
}
