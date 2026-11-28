package com.majedsoleman.tanzeelati

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

/**
 * يستقبل الرابط من قائمة المشاركة ويبدأ التنزيل مباشرة دون فتح التطبيق.
 * الشاشة شفافة وتُغلق فوراً، والتقدم يظهر في الإشعارات.
 */
class ShareReceiverActivity : AppCompatActivity() {

    private var analysis: LinkAnalysis? = null
    private var handled = false

    private val permissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
            val storageDenied = Build.VERSION.SDK_INT <= Build.VERSION_CODES.P &&
                result[Manifest.permission.WRITE_EXTERNAL_STORAGE] == false
            if (storageDenied) {
                toast("لا يمكن التنزيل بدون إذن التخزين")
                finish()
            } else {
                startDownload()
            }
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // نتيجة الورقة السفلية (اختيار الصيغة) أو إغلاقها بدون اختيار
        supportFragmentManager.setFragmentResultListener(DownloadOptionsSheet.RESULT_KEY, this) { _, bundle ->
            val option = bundle.getString(DownloadOptionsSheet.EXTRA_OPTION)
                ?.let { runCatching { DownloadOption.valueOf(it) }.getOrNull() }
            val url = analysis?.url
            if (!handled && option != null && url != null) {
                handled = true
                Prefs.setDefaultOption(this, option)
                DownloadService.start(this, url, option)
                toast("بدأ التنزيل، تابع التقدم من الإشعارات")
            }
            finish()
        }
        supportFragmentManager.setFragmentResultListener(DownloadOptionsSheet.DISMISS_KEY, this) { _, _ ->
            if (!handled) finish()
        }

        if (savedInstanceState != null) return

        val text = when (intent?.action) {
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            Intent.ACTION_VIEW -> intent.dataString
            else -> null
        }
        val result = PlatformDetector.analyze(text?.take(2000))
        analysis = result
        if (result.url == null || (!result.isResolvable && !result.isDirectFile)) {
            toast(result.message)
            finish()
            return
        }

        val needed = mutableListOf<String>()
        if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.P && !isGranted(Manifest.permission.WRITE_EXTERNAL_STORAGE)) {
            needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !isGranted(Manifest.permission.POST_NOTIFICATIONS)) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (needed.isEmpty()) {
            startDownload()
        } else {
            permissionLauncher.launch(needed.toTypedArray())
        }
    }

    private fun startDownload() {
        val a = analysis
        val url = a?.url
        if (a == null || url == null) {
            finish()
            return
        }
        if (a.isResolvable) {
            if (Prefs.askFormatOnShare(this)) {
                // نعرض اختيار الصيغة فوق التطبيق الحالي دون فتح تنزيلاتي
                window.decorView.post {
                    val fm = supportFragmentManager
                    if (!isFinishing && !fm.isStateSaved) {
                        DownloadOptionsSheet.newInstance(a.platform.displayName).show(fm, "options")
                    } else {
                        quickStart(url)
                    }
                }
                return
            }
            quickStart(url)
            return
        } else if (a.isDirectFile) {
            val helper = DownloadManagerHelper(this)
            if (helper.findActiveDownload(url) != null) {
                toast("هذا الرابط قيد التنزيل بالفعل")
            } else {
                var name = helper.fileNameFromUrl(url)
                if (helper.alreadyDownloaded(name)) {
                    val base = name.substringBeforeLast('.')
                    val ext = name.substringAfterLast('.', "mp4")
                    name = "${base}_${System.currentTimeMillis()}.$ext"
                }
                try {
                    helper.enqueue(url, name)
                    toast("بدأ التنزيل، تابع التقدم من الإشعارات")
                } catch (e: Exception) {
                    toast("تعذر بدء التنزيل. تحقق من الرابط وحاول مرة أخرى.")
                }
            }
        }
        finish()
    }

    private fun quickStart(url: String) {
        handled = true
        DownloadService.start(this, url, Prefs.defaultOption(this))
        toast("بدأ التنزيل، تابع التقدم من الإشعارات")
        finish()
    }

    private fun isGranted(permission: String): Boolean =
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED

    private fun toast(message: String) =
        Toast.makeText(applicationContext, message, Toast.LENGTH_LONG).show()
}
