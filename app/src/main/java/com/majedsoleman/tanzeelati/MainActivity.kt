package com.majedsoleman.tanzeelati

import android.Manifest
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.majedsoleman.tanzeelati.databinding.ActivityMainBinding
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var downloadHelper: DownloadManagerHelper
    private lateinit var repository: VideoRepository

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val handler = Handler(Looper.getMainLooper())

    private var currentUrl: String? = null
    private var currentAnalysis: LinkAnalysis? = null
    private var currentFileName: String? = null
    private var activeDownloadId: Long = -1L
    private var pendingAfterPermission: (() -> Unit)? = null

    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
            val action = pendingAfterPermission
            pendingAfterPermission = null
            val storageDenied = Build.VERSION.SDK_INT <= Build.VERSION_CODES.P &&
                result[Manifest.permission.WRITE_EXTERNAL_STORAGE] == false
            if (storageDenied) {
                showResult("لا يمكن التنزيل بدون إذن التخزين", false)
            } else {
                action?.invoke()
            }
        }

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (activeDownloadId == -1L) return
            val p = downloadHelper.queryProgress(activeDownloadId)
            if (p == null) {
                finishDownload("تم إلغاء التنزيل", false)
                return
            }
            updateProgress(p)
            when (p.status) {
                DownloadManager.STATUS_SUCCESSFUL -> {
                    val doneUri = repository.contentUriFor(activeDownloadId)
                    finishDownload(downloadHelper.statusMessage(p), true)
                    if (doneUri != null) showOpenButton(doneUri, false)
                }
                DownloadManager.STATUS_FAILED ->
                    finishDownload(downloadHelper.statusMessage(p), false)
                else -> handler.postDelayed(this, 700)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        downloadHelper = DownloadManagerHelper(this)
        repository = VideoRepository(this)

        binding.btnPaste.setOnClickListener { pasteFromClipboard() }
        binding.btnAnalyze.setOnClickListener { analyzeText(currentUrl) }
        binding.btnDownload.setOnClickListener { onDownloadClicked() }
        binding.btnDownloads.setOnClickListener {
            startActivity(Intent(this, DownloadsActivity::class.java))
        }
        binding.tvDevTelegram.setOnClickListener { openTelegram() }
        binding.tvAppName.setOnClickListener {
            startActivity(Intent(this, SettingsActivity::class.java))
        }

        supportFragmentManager.setFragmentResultListener(
            DownloadOptionsSheet.RESULT_KEY, this
        ) { _, bundle ->
            val option = bundle.getString(DownloadOptionsSheet.EXTRA_OPTION)
                ?.let { runCatching { DownloadOption.valueOf(it) }.getOrNull() }
            if (option != null) startSocialDownload(option)
        }

        if (savedInstanceState == null) handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        scope.cancel()
        super.onDestroy()
    }

    // ---------- استقبال الروابط ----------

    private fun handleIntent(intent: Intent?) {
        val text = when (intent?.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            Intent.ACTION_VIEW -> intent.dataString
            else -> null
        }
        if (!text.isNullOrBlank()) analyzeText(text.take(2000))
    }

    private fun pasteFromClipboard() {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = cm.primaryClip
        val text = if (clip != null && clip.itemCount > 0) {
            clip.getItemAt(0).coerceToText(this)?.toString()
        } else null
        if (text.isNullOrBlank()) {
            showResult("الحافظة فارغة", false)
        } else {
            analyzeText(text.take(2000))
        }
    }

    // ---------- تحليل الرابط ----------

    private fun analyzeText(text: String?) {
        hideResult()
        if (text.isNullOrBlank()) {
            showResult("لا يوجد رابط. الصق رابطاً أو شاركه من تطبيق آخر.", false)
            return
        }
        val analysis = PlatformDetector.analyze(text)
        currentAnalysis = analysis
        val url = analysis.url
        currentUrl = url

        if (url == null) {
            binding.previewCard.visibility = View.GONE
            showResult(analysis.message, false)
            return
        }

        binding.tvUrl.text = url
        binding.previewCard.visibility = View.VISIBLE
        binding.tvPlatform.text = analysis.platform.displayName
        binding.tvAnalysis.text = analysis.message

        if (analysis.isResolvable) {
            currentFileName = null
            binding.tvFileName.visibility = View.GONE
            binding.btnDownload.text = "اختيار الصيغة والتحميل"
            binding.btnDownload.visibility = View.VISIBLE
            showOptionsSheet(analysis.platform.displayName)
        } else if (analysis.isDirectFile) {
            binding.btnDownload.text = "تحميل الفيديو"
            val name = downloadHelper.fileNameFromUrl(url)
            currentFileName = name
            binding.tvFileName.text = name
            binding.tvFileName.visibility = View.VISIBLE
            binding.btnDownload.visibility = View.VISIBLE
        } else {
            currentFileName = null
            binding.tvFileName.visibility = View.GONE
            binding.btnDownload.visibility = View.GONE
        }
    }

    // ---------- التنزيل ----------

    private fun onDownloadClicked() {
        val analysis = currentAnalysis
        val url = analysis?.url
        if (analysis != null && analysis.isResolvable) {
            showOptionsSheet(analysis.platform.displayName)
            return
        }
        if (analysis == null || !analysis.isDirectFile || url == null) return
        val name = currentFileName ?: downloadHelper.fileNameFromUrl(url)

        if (downloadHelper.findActiveDownload(url) != null) {
            showResult("هذا الرابط قيد التنزيل بالفعل", false)
            return
        }

        scope.launch {
            val done = repository.findCompletedByUrl(url)
            if (done != null || downloadHelper.alreadyDownloaded(name)) {
                MaterialAlertDialogBuilder(this@MainActivity)
                    .setTitle("تم تنزيل هذا الفيديو من قبل")
                    .setMessage("هل تريد تنزيله مرة أخرى؟")
                    .setPositiveButton("تنزيل مرة أخرى") { _, _ ->
                        beginDownload(url, uniqueName(name))
                    }
                    .setNegativeButton("إلغاء", null)
                    .show()
            } else {
                beginDownload(url, name)
            }
        }
    }

    private fun showOptionsSheet(platformName: String) {
        val fm = supportFragmentManager
        if (fm.isStateSaved || fm.findFragmentByTag("options") != null) return
        DownloadOptionsSheet.newInstance(platformName).show(fm, "options")
    }

    /** تنزيل من منصة تواصل حسب الصيغة المختارة في الورقة السفلية. */
    private fun startSocialDownload(option: DownloadOption) {
        val pageUrl = currentUrl ?: return
        ensurePermissions {
            hideResult()
            binding.btnDownload.isEnabled = false
            binding.progressBox.visibility = View.VISIBLE
            binding.progressDownload.isIndeterminate = true
            binding.tvProgress.text = "جارٍ تجهيز الرابط..."
            scope.launch {
                try {
                    val saved = MediaResolver.download(this@MainActivity, pageUrl, option) { pct ->
                        runOnUiThread {
                            binding.progressDownload.isIndeterminate = false
                            binding.progressDownload.setProgressCompat(pct, true)
                            binding.tvProgress.text = "$pct% - جارٍ التنزيل..."
                        }
                    }
                    val where = if (saved.isAudio) "Music/Tanzeelati" else "Movies/Tanzeelati"
                    finishDownload("اكتمل التنزيل. الملف في $where", true)
                    showOpenButton(saved.uri, saved.isAudio)
                } catch (e: ResolveException) {
                    finishDownload(e.message ?: "تعذر تجهيز الرابط", false)
                } catch (e: Exception) {
                    val reason = e.message.orEmpty().lines()
                        .lastOrNull { it.contains("ERROR", ignoreCase = true) }
                        ?.take(160)
                        ?: e.message.orEmpty().take(160)
                    finishDownload("تعذر التنزيل. $reason", false)
                }
            }
        }
    }

    private fun uniqueName(name: String): String {
        val base = name.substringBeforeLast('.')
        val ext = name.substringAfterLast('.', "mp4")
        return "${base}_${System.currentTimeMillis()}.$ext"
    }

    private fun beginDownload(url: String, fileName: String) {
        ensurePermissions { startDownload(url, fileName) }
    }

    private fun ensurePermissions(onReady: () -> Unit) {
        val needed = mutableListOf<String>()
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P && !isGranted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
            needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !isGranted(Manifest.permission.POST_NOTIFICATIONS)) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (needed.isEmpty()) {
            onReady()
        } else {
            pendingAfterPermission = onReady
            permissionLauncher.launch(needed.toTypedArray())
        }
    }

    private fun isGranted(permission: String): Boolean =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    private fun startDownload(
        url: String,
        fileName: String,
        headers: Map<String, String> = emptyMap()
    ) {
        val id = try {
            downloadHelper.enqueue(url, fileName, headers)
        } catch (e: Exception) {
            showResult("تعذر بدء التنزيل. تحقق من الرابط وحاول مرة أخرى.", false)
            return
        }
        activeDownloadId = id
        hideResult()
        binding.btnDownload.isEnabled = false
        binding.progressBox.visibility = View.VISIBLE
        binding.progressDownload.isIndeterminate = true
        binding.tvProgress.text = "في الانتظار..."
        handler.removeCallbacks(pollRunnable)
        handler.post(pollRunnable)
    }

    private fun updateProgress(p: DownloadProgress) {
        val pct = p.percent
        if (pct >= 0) {
            binding.progressDownload.isIndeterminate = false
            binding.progressDownload.setProgressCompat(pct, true)
            binding.tvProgress.text = "$pct% - ${downloadHelper.statusMessage(p)}"
        } else {
            binding.progressDownload.isIndeterminate = true
            binding.tvProgress.text = downloadHelper.statusMessage(p)
        }
    }

    private fun finishDownload(message: String, success: Boolean) {
        handler.removeCallbacks(pollRunnable)
        activeDownloadId = -1L
        binding.btnDownload.isEnabled = true
        if (success) {
            binding.progressDownload.isIndeterminate = false
            binding.progressDownload.setProgressCompat(100, true)
        } else {
            binding.progressBox.visibility = View.GONE
        }
        showResult(message, success)
    }

    // ---------- واجهة ----------

    private fun showResult(message: String, success: Boolean) {
        binding.tvResult.text = message
        binding.tvResult.setTextColor(
            ContextCompat.getColor(this, if (success) R.color.success_green else R.color.error_red)
        )
        binding.tvResult.visibility = View.VISIBLE
    }

    private fun hideResult() {
        binding.tvResult.visibility = View.GONE
        binding.btnOpenMedia.visibility = View.GONE
    }

    /** يظهر زر "فتح الفيديو/الموسيقى" بعد اكتمال التنزيل. */
    private fun showOpenButton(uri: Uri, isAudio: Boolean) {
        binding.btnOpenMedia.text = if (isAudio) "فتح الموسيقى" else "فتح الفيديو"
        binding.btnOpenMedia.visibility = View.VISIBLE
        binding.btnOpenMedia.setOnClickListener {
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, if (isAudio) "audio/*" else "video/*")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            try {
                startActivity(intent)
            } catch (e: ActivityNotFoundException) {
                showResult("لا يوجد تطبيق لتشغيل هذا الملف", false)
            }
        }
    }

    private fun openTelegram() {
        val uri = Uri.parse("https://t.me/M2DSN")
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).setPackage("org.telegram.messenger"))
        } catch (e: ActivityNotFoundException) {
            try {
                val browser = Intent.makeMainSelectorActivity(
                    Intent.ACTION_MAIN, Intent.CATEGORY_APP_BROWSER
                )
                browser.data = uri
                startActivity(browser)
            } catch (e2: Exception) {
                showResult("تعذر فتح الرابط", false)
            }
        }
    }
}
