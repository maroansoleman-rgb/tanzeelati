package com.majedsoleman.tanzeelati

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import com.majedsoleman.tanzeelati.databinding.ActivitySettingsBinding

class SettingsActivity : AppCompatActivity() {

    private lateinit var binding: ActivitySettingsBinding

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(binding.root)

        val version = try {
            packageManager.getPackageInfo(packageName, 0).versionName ?: "1.0"
        } catch (e: Exception) {
            "1.0"
        }
        binding.tvVersion.text = "الإصدار $version"

        binding.btnBack.setOnClickListener { finish() }
        binding.btnTelegram.setOnClickListener { openTelegram() }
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
