package com.majedsoleman.tanzeelati

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.IBinder
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.yausername.youtubedl_android.YoutubeDL
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * خدمة تنزيل تعمل في الخلفية مع إشعار يعرض التقدم.
 * التنزيلات تُنفَّذ واحداً بعد الآخر.
 */
class DownloadService : Service() {

    companion object {
        private const val ACTION_START = "com.majedsoleman.tanzeelati.action.START"
        private const val ACTION_CANCEL = "com.majedsoleman.tanzeelati.action.CANCEL"
        private const val EXTRA_URL = "url"
        private const val EXTRA_OPTION = "option"
        private const val EXTRA_JOB = "job"

        private const val CH_PROGRESS = "downloads_progress"
        private const val CH_DONE = "downloads_done"
        private const val FG_ID = 1001
        private const val DONE_ID_BASE = 2000

        private val counter = AtomicInteger(0)

        fun start(context: Context, url: String, option: DownloadOption) {
            val intent = Intent(context, DownloadService::class.java)
                .setAction(ACTION_START)
                .putExtra(EXTRA_URL, url)
                .putExtra(EXTRA_OPTION, option.name)
            ContextCompat.startForegroundService(context, intent)
        }

        fun cancel(context: Context, jobId: Int) {
            val intent = Intent(context, DownloadService::class.java)
                .setAction(ACTION_CANCEL)
                .putExtra(EXTRA_JOB, jobId)
            context.startService(intent)
        }
    }

    private class Handle(val id: Int, val url: String, val option: DownloadOption) {
        val processId = "tanzeelati-$id"

        @Volatile
        var cancelled = false

        @Volatile
        var title = ""
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val gate = Mutex()
    private val handles = ConcurrentHashMap<Int, Handle>()
    private var foregroundStarted = false
    private var lastStartId = 0

    @Volatile
    private var lastNotifyAt = 0L

    private val nm: NotificationManager
        get() = getSystemService(NotificationManager::class.java)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId

        val action = intent?.action
        if (intent != null && action == ACTION_CANCEL) {
            handles[intent.getIntExtra(EXTRA_JOB, -1)]?.let { cancelJob(it) }
            if (handles.isEmpty()) stopSelf(startId)
            return START_NOT_STICKY
        }

        createChannels()
        if (!foregroundStarted) {
            try {
                ServiceCompat.startForeground(
                    this, FG_ID,
                    progressNotification(null, -1, "جارٍ تجهيز الرابط..."),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
                foregroundStarted = true
            } catch (e: Exception) {
                // لو منع النظام الخدمة الأمامية نكمل التنزيل بدونها قدر الإمكان
            }
        }

        val url = intent?.getStringExtra(EXTRA_URL)
        val option = intent?.getStringExtra(EXTRA_OPTION)
            ?.let { runCatching { DownloadOption.valueOf(it) }.getOrNull() }
        if (action != ACTION_START || url == null || option == null) {
            finishIfIdle()
            return START_NOT_STICKY
        }

        val handle = Handle(counter.incrementAndGet(), url, option)
        handles[handle.id] = handle
        scope.launch { runJob(handle) }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        handles.values.forEach { h ->
            h.cancelled = true
            MediaResolver.markCancelled(h.processId)
            runCatching { YoutubeDL.getInstance().destroyProcessById(h.processId) }
        }
        scope.cancel()
        super.onDestroy()
    }

    // ---------- تنفيذ التنزيل ----------

    private suspend fun runJob(h: Handle) {
        try {
            gate.withLock {
                if (h.cancelled) {
                    publishCancelled(h)
                } else {
                    execute(h)
                }
            }
        } finally {
            handles.remove(h.id)
            finishIfIdle()
        }
    }

    private suspend fun execute(h: Handle) {
        val platform = PlatformDetector.detect(h.url)
        h.title = if (platform == Platform.UNKNOWN) {
            runCatching { Uri.parse(h.url).host }.getOrNull().orEmpty()
        } else {
            platform.displayName
        }
        update(h, Phase.PREPARING, -1, "جارٍ تجهيز الرابط...")
        try {
            val saved = MediaResolver.download(
                context = applicationContext,
                pageUrl = h.url,
                option = h.option,
                processId = h.processId,
                onProgress = { pct ->
                    if (pct < 0) {
                        update(h, Phase.PROCESSING, -1, "جارٍ المعالجة والحفظ...")
                    } else {
                        update(h, Phase.DOWNLOADING, pct, "$pct% - جارٍ التنزيل...")
                    }
                },
                onTitle = { t -> h.title = t }
            )
            publishDone(h, saved)
        } catch (e: Exception) {
            if (h.cancelled) publishCancelled(h) else publishFailed(h, MediaResolver.friendlyError(e))
        }
    }

    private fun cancelJob(h: Handle) {
        h.cancelled = true
        MediaResolver.markCancelled(h.processId)
        runCatching { YoutubeDL.getInstance().destroyProcessById(h.processId) }
    }

    private fun finishIfIdle() {
        if (handles.isEmpty()) {
            if (foregroundStarted) {
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                foregroundStarted = false
            }
            stopSelf(lastStartId)
        }
    }

    // ---------- نشر الحالة والإشعارات ----------

    private fun update(h: Handle, phase: Phase, pct: Int, message: String) {
        DownloadTracker.state.value = DownloadUiState(h.id, phase, pct, message, h.title)
        val now = SystemClock.elapsedRealtime()
        // النظام يتجاهل الإشعارات المتكررة بسرعة، فنحدّث كل ~0.4 ثانية فقط
        if (phase == Phase.DOWNLOADING && now - lastNotifyAt < 400) return
        lastNotifyAt = now
        nm.notify(FG_ID, progressNotification(h, pct, message))
    }

    private fun publishDone(h: Handle, saved: SavedMedia) {
        val where = when (saved.kind) {
            MediaKind.AUDIO -> "Music/Tanzeelati"
            MediaKind.IMAGE -> "Pictures/Tanzeelati"
            MediaKind.VIDEO -> "Movies/Tanzeelati"
        }
        val message = saved.summary?.let { "اكتمل التنزيل. $it" } ?: "اكتمل التنزيل. الملف في $where"
        DownloadTracker.state.value = DownloadUiState(
            h.id, Phase.DONE, 100, message, saved.displayName, saved.uri,
            saved.isAudio, saved.isImage
        )
        nm.notify(
            DONE_ID_BASE + h.id,
            doneNotification(
                h.id, saved.displayName, message, saved.uri, saved.isAudio, saved.isImage
            )
        )
    }

    private fun publishFailed(h: Handle, reason: String) {
        DownloadTracker.state.value = DownloadUiState(
            h.id, Phase.FAILED, -1, reason, h.title, browserUrl = h.url
        )
        nm.notify(
            DONE_ID_BASE + h.id,
            doneNotification(
                h.id, h.title.ifBlank { "تنزيلاتي" }, reason, null, false,
                browserUrl = h.url
            )
        )
    }

    private fun publishCancelled(h: Handle) {
        DownloadTracker.state.value =
            DownloadUiState(h.id, Phase.CANCELLED, -1, "تم إلغاء التنزيل", h.title)
    }

    private fun createChannels() {
        nm.createNotificationChannel(
            NotificationChannel(CH_PROGRESS, "تقدم التنزيل", NotificationManager.IMPORTANCE_LOW)
                .apply { setShowBadge(false) }
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_DONE, "اكتمال التنزيل", NotificationManager.IMPORTANCE_DEFAULT)
        )
    }

    private fun openAppIntent(): PendingIntent = PendingIntent.getActivity(
        this, 0,
        Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    private fun progressNotification(h: Handle?, pct: Int, message: String): Notification {
        val waiting = handles.size - 1
        val suffix = if (waiting > 0) " (+$waiting بالانتظار)" else ""
        val builder = NotificationCompat.Builder(this, CH_PROGRESS)
            .setSmallIcon(R.drawable.ic_stat_download)
            .setContentTitle(h?.title?.ifBlank { null } ?: "تنزيلاتي")
            .setContentText(message + suffix)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, pct.coerceAtLeast(0), pct < 0)
            .setContentIntent(openAppIntent())
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        if (h != null) {
            val cancel = PendingIntent.getService(
                this, h.id,
                Intent(this, DownloadService::class.java)
                    .setAction(ACTION_CANCEL)
                    .putExtra(EXTRA_JOB, h.id),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
            builder.addAction(0, "إلغاء", cancel)
        }
        return builder.build()
    }

    private fun doneNotification(
        jobId: Int, title: String, text: String, uri: Uri?, isAudio: Boolean,
        isImage: Boolean = false,
        browserUrl: String? = null
    ): Notification {
        val contentIntent = if (browserUrl != null) {
            PendingIntent.getActivity(
                this, jobId,
                Intent(this, BrowserCaptureActivity::class.java)
                    .putExtra("url", browserUrl),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
        } else if (uri != null) {
            val view = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, if (isAudio) "audio/*" else if (isImage) "image/*" else "video/*")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            PendingIntent.getActivity(
                this, jobId, view,
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            )
        } else {
            openAppIntent()
        }
        return NotificationCompat.Builder(this, CH_DONE)
            .setSmallIcon(R.drawable.ic_stat_download)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setContentIntent(contentIntent)
            .build()
    }
}
