package com.majedsoleman.tanzeelati

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.text.format.Formatter
import android.view.View
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.majedsoleman.tanzeelati.databinding.ActivitySettingsBinding
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.io.File

class SettingsActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_CHECK_NOW = "check_now"
    }

    private lateinit var binding: ActivitySettingsBinding
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private var available: UpdateResult.Available? = null
    private var downloadedApk: File? = null
    private var downloadedVersion: String? = null
    private var busy = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(binding.root)

        binding.tvVersion.text = "الإصدار ${UpdateManager.installedVersion(this)}"

        binding.switchAskFormat.isChecked = Prefs.askFormatOnShare(this)
        binding.switchAskFormat.setOnCheckedChangeListener { _, checked ->
            Prefs.setAskFormatOnShare(this, checked)
        }

        binding.btnBack.setOnClickListener { finish() }
        binding.btnTelegram.setOnClickListener { openTelegram() }
        binding.btnWhatsapp.setOnClickListener { openWhatsapp() }
        binding.btnCheckUpdate.setOnClickListener { checkForUpdate() }
        binding.btnInstallUpdate.setOnClickListener { onInstallClicked() }

        if (savedInstanceState == null && intent.getBooleanExtra(EXTRA_CHECK_NOW, false)) {
            checkForUpdate()
        }
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    // ---------- التحديثات ----------

    private fun checkForUpdate() {
        if (busy) return
        setBusy(true)
        binding.btnInstallUpdate.visibility = View.GONE
        binding.progressUpdate.visibility = View.GONE
        showStatus("جارٍ البحث عن تحديثات...", false)
        scope.launch {
            when (val r = UpdateManager.checkLatest(this@SettingsActivity)) {
                is UpdateResult.Available -> {
                    available = r
                    Prefs.markChecked(this@SettingsActivity)
                    val size = if (r.sizeBytes > 0) {
                        " (${Formatter.formatShortFileSize(this@SettingsActivity, r.sizeBytes)})"
                    } else ""
                    val notes = if (r.notes.isNotBlank()) "\n${r.notes.take(300)}" else ""
                    showStatus("يتوفر إصدار جديد: ${r.versionName}$size$notes", false)
                    binding.btnInstallUpdate.text = "تنزيل وتثبيت التحديث"
                    binding.btnInstallUpdate.visibility = View.VISIBLE
                }
                UpdateResult.UpToDate -> {
                    Prefs.markChecked(this@SettingsActivity)
                    showStatus("أنت تستخدم أحدث إصدار", false)
                }
                is UpdateResult.Error -> showStatus(r.message, true)
            }
            setBusy(false)
        }
    }

    private fun onInstallClicked() {
        if (busy) return
        val info = available ?: return
        val cached = downloadedApk
        if (cached != null && cached.exists() && downloadedVersion == info.versionName) {
            install(cached)
            return
        }
        setBusy(true)
        binding.btnInstallUpdate.visibility = View.GONE
        binding.progressUpdate.visibility = View.VISIBLE
        binding.progressUpdate.setProgressCompat(0, false)
        showStatus("جارٍ تنزيل التحديث...", false)
        scope.launch {
            try {
                val file = UpdateManager.downloadApk(this@SettingsActivity, info.apkUrl) { p ->
                    runOnUiThread {
                        binding.progressUpdate.setProgressCompat(p, true)
                        binding.tvUpdateStatus.text = "جارٍ تنزيل التحديث... $p%"
                    }
                }
                downloadedApk = file
                downloadedVersion = info.versionName
                binding.progressUpdate.visibility = View.GONE
                binding.btnInstallUpdate.text = "تثبيت التحديث"
                binding.btnInstallUpdate.visibility = View.VISIBLE
                setBusy(false)
                install(file)
            } catch (e: Exception) {
                binding.progressUpdate.visibility = View.GONE
                binding.btnInstallUpdate.text = "إعادة المحاولة"
                binding.btnInstallUpdate.visibility = View.VISIBLE
                showStatus("تعذر تنزيل التحديث. تحقق من الإنترنت وحاول مرة أخرى", true)
                setBusy(false)
            }
        }
    }

    private fun install(apk: File) {
        if (!packageManager.canRequestPackageInstalls()) {
            showStatus("فعّل السماح بالتثبيت لتنزيلاتي، ثم ارجع واضغط \"تثبيت التحديث\"", true)
            try {
                startActivity(
                    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName"))
                )
            } catch (e: Exception) {
                Toast.makeText(this, "فعّل تثبيت التطبيقات من هذا المصدر من إعدادات الجهاز", Toast.LENGTH_LONG).show()
            }
            return
        }
        if (!UpdateManager.signaturesMatch(this, apk)) {
            showStatus(
                "تنبيه: التحديث موقّع بمفتاح مختلف عن نسختك الحالية، وقد يفشل التثبيت. " +
                    "إذا فشل، احذف التطبيق ثم ثبّت النسخة الجديدة مرة واحدة.",
                true
            )
        } else {
            showStatus("جارٍ فتح شاشة التثبيت...", false)
        }
        try {
            startActivity(UpdateManager.installIntent(this, apk))
        } catch (e: ActivityNotFoundException) {
            showStatus("تعذر فتح شاشة التثبيت", true)
        }
    }

    private fun setBusy(value: Boolean) {
        busy = value
        binding.btnCheckUpdate.isEnabled = !value
    }

    private fun showStatus(message: String, isError: Boolean) {
        binding.tvUpdateStatus.text = message
        binding.tvUpdateStatus.setTextColor(
            ContextCompat.getColor(this, if (isError) R.color.error_red else R.color.text_primary)
        )
    }

    private fun openWhatsapp() {
        val uri = Uri.parse("https://wa.me/963985582031")
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri).setPackage("com.whatsapp"))
        } catch (e: Exception) {
            try {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            } catch (e2: Exception) {
                Toast.makeText(this, "تعذر فتح واتساب", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun openTelegram() {
        val uri = Uri.parse("https://t.me/M2DSN")
        try {
            val browser = Intent.makeMainSelectorActivity(
                Intent.ACTION_MAIN, Intent.CATEGORY_APP_BROWSER
            )
            browser.data = uri
            startActivity(browser)
        } catch (e: Exception) {
            Toast.makeText(this, "تعذر فتح الرابط", Toast.LENGTH_SHORT).show()
        }
    }
}
