package com.majedsoleman.tanzeelati

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

sealed class UpdateResult {
    data class Available(
        val versionName: String,
        val notes: String,
        val apkUrl: String,
        val sizeBytes: Long
    ) : UpdateResult()

    object UpToDate : UpdateResult()

    data class Error(val message: String) : UpdateResult()
}

/** يبحث عن آخر إصدار في GitHub Releases وينزّله ويثبّته. */
object UpdateManager {

    /** مستودع المشروع على GitHub (المالك/الاسم). يجب أن يكون عاماً. */
    const val GITHUB_REPO = "maroansoleman-rgb/tanzeelati"

    private const val LATEST_URL = "https://api.github.com/repos/$GITHUB_REPO/releases/latest"

    fun installedVersion(context: Context): String = try {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0"
    } catch (e: Exception) {
        "0"
    }

    private fun open(url: String): HttpURLConnection =
        (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("User-Agent", "Tanzeelati-Android")
            setRequestProperty("Accept", "application/vnd.github+json")
        }

    /**
     * نجرب GitHub API أولاً (فيه ملاحظات الإصدار وحجم الملف)، وإذا رفض الطلب
     * (مثل 403 بسبب حد الطلبات على شبكات الجوال) ننتقل لصفحة الإصدارات العادية.
     */
    suspend fun checkLatest(context: Context): UpdateResult = withContext(Dispatchers.IO) {
        val viaApi = try {
            checkViaApi(context)
        } catch (e: Exception) {
            null
        }
        viaApi ?: checkViaWeb(context)
    }

    /** يرجع null إذا وجب الانتقال للطريقة البديلة. */
    private fun checkViaApi(context: Context): UpdateResult? {
        val conn = open(LATEST_URL)
        try {
            val code = conn.responseCode
            if (code == 404) {
                return UpdateResult.Error("لا توجد إصدارات منشورة حتى الآن")
            }
            if (code != 200) return null
            val json = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
            val version = json.getString("tag_name").removePrefix("v").trim()

            var apkUrl: String? = null
            var size = 0L
            val assets = json.optJSONArray("assets")
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val a = assets.getJSONObject(i)
                    if (a.optString("name").endsWith(".apk", ignoreCase = true)) {
                        apkUrl = a.optString("browser_download_url")
                        size = a.optLong("size", 0L)
                        break
                    }
                }
            }

            return if (!isNewer(version, installedVersion(context))) {
                UpdateResult.UpToDate
            } else if (apkUrl.isNullOrBlank()) {
                UpdateResult.Error("لا يوجد ملف APK في آخر إصدار")
            } else {
                UpdateResult.Available(version, json.optString("body").trim(), apkUrl, size)
            }
        } finally {
            conn.disconnect()
        }
    }

    /** البديل: صفحة github.com/.../releases/latest تعيد توجيهاً إلى وسم آخر إصدار. */
    private fun checkViaWeb(context: Context): UpdateResult {
        try {
            val conn = open("https://github.com/$GITHUB_REPO/releases/latest").apply {
                instanceFollowRedirects = false
                setRequestProperty("Accept", "text/html")
            }
            val code = conn.responseCode
            val location = conn.getHeaderField("Location")
            conn.disconnect()
            if (code == 404) return UpdateResult.Error("لا توجد إصدارات منشورة حتى الآن")
            if (code !in 300..399 || location.isNullOrBlank() || !location.contains("/releases/tag/")) {
                return UpdateResult.Error("تعذر الاتصال بالخادم (رمز $code)")
            }
            val tag = Uri.decode(
                location.substringAfter("/releases/tag/").substringBefore('?').substringBefore('#')
            ).trim()
            val version = tag.removePrefix("v").trim()
            if (version.isEmpty()) return UpdateResult.Error("تعذر قراءة معلومات التحديث")

            if (!isNewer(version, installedVersion(context))) return UpdateResult.UpToDate

            // نبحث عن رابط ملف APK الفعلي في صفحة ملفات الإصدار، وإلا نستخدم الاسم المعتاد
            var apkUrl: String? = null
            try {
                val c2 = open("https://github.com/$GITHUB_REPO/releases/expanded_assets/$tag").apply {
                    setRequestProperty("Accept", "text/html")
                }
                if (c2.responseCode == 200) {
                    val html = c2.inputStream.bufferedReader().use { it.readText() }
                    val href = Regex("""href=["']([^"']+\.apk)""", RegexOption.IGNORE_CASE)
                        .find(html)?.groupValues?.get(1)
                    if (href != null) {
                        apkUrl = if (href.startsWith("http")) href else "https://github.com$href"
                    }
                }
                c2.disconnect()
            } catch (_: Exception) {
            }
            if (apkUrl == null) {
                apkUrl = "https://github.com/$GITHUB_REPO/releases/download/$tag/Tanzeelati-$version.apk"
            }
            return UpdateResult.Available(version, "", apkUrl, 0L)
        } catch (e: IOException) {
            return UpdateResult.Error("تعذر الاتصال. تحقق من الإنترنت وحاول مرة أخرى")
        } catch (e: Exception) {
            return UpdateResult.Error("تعذر قراءة معلومات التحديث")
        }
    }

    /** يقارن أرقام الإصدار رقماً رقماً (1.2.10 أحدث من 1.2.9). */
    fun isNewer(remote: String, local: String): Boolean {
        fun parts(v: String) = v.split('.').map { seg ->
            seg.takeWhile { it.isDigit() }.toIntOrNull() ?: 0
        }
        val r = parts(remote)
        val l = parts(local)
        for (i in 0 until maxOf(r.size, l.size)) {
            val a = r.getOrElse(i) { 0 }
            val b = l.getOrElse(i) { 0 }
            if (a != b) return a > b
        }
        return false
    }

    suspend fun downloadApk(
        context: Context,
        url: String,
        onProgress: (Int) -> Unit
    ): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "updates").apply {
            mkdirs()
            listFiles()?.forEach { it.delete() }
        }
        val out = File(dir, "Tanzeelati-update.apk")
        val conn = open(url)
        if (conn.responseCode != 200) throw IOException("HTTP ${conn.responseCode}")
        val total = conn.contentLengthLong
        conn.inputStream.use { input ->
            out.outputStream().use { output ->
                val buf = ByteArray(64 * 1024)
                var done = 0L
                var last = -1
                while (true) {
                    val n = input.read(buf)
                    if (n < 0) break
                    output.write(buf, 0, n)
                    done += n
                    if (total > 0) {
                        val p = (done * 100 / total).toInt()
                        if (p != last) {
                            last = p
                            onProgress(p)
                        }
                    }
                }
            }
        }
        if (out.length() < 100_000) throw IOException("الملف المنزّل غير صالح")
        out
    }

    fun installIntent(context: Context, apk: File): Intent {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", apk)
        return Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    /** هل التحديث موقّع بنفس مفتاح النسخة المثبتة؟ (شرط لنجاح التحديث فوق التطبيق). */
    @Suppress("DEPRECATION")
    fun signaturesMatch(context: Context, apk: File): Boolean {
        return try {
            val pm = context.packageManager
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                PackageManager.GET_SIGNING_CERTIFICATES
            } else {
                PackageManager.GET_SIGNATURES
            }
            val mine = signers(pm.getPackageInfo(context.packageName, flags))
            val theirs = signers(pm.getPackageArchiveInfo(apk.absolutePath, flags))
            theirs.isEmpty() || mine == theirs
        } catch (e: Exception) {
            true
        }
    }

    @Suppress("DEPRECATION")
    private fun signers(info: PackageInfo?): Set<String> {
        if (info == null) return emptySet()
        val sigs = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.signingInfo?.apkContentsSigners
        } else {
            info.signatures
        }
        val digest = MessageDigest.getInstance("SHA-256")
        return sigs?.map { s -> digest.digest(s.toByteArray()).joinToString("") { "%02x".format(it) } }
            ?.toSet().orEmpty()
    }
}
