package com.majedsoleman.tanzeelati

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

/**
 * متصفح داخلي احتياطي: يفتح صفحة المنشور ويلتقط رابط الفيديو الحقيقي أثناء تشغيله
 * (كما يفعل متصفح عادي)، ثم ينزّله بنفس جلسة المتصفح.
 * لا يمكن الخروج منه إلا بعد نجاح التنزيل أو بتأكيد صريح من المستخدم.
 */
class BrowserCaptureActivity : AppCompatActivity() {

    companion object {
        private const val EXTRA_URL = "url"
        private const val MIN_VIDEO_BYTES = 150_000L
        private const val MOBILE_UA =
            "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 " +
                "(KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36"

        fun start(context: Context, url: String) {
            context.startActivity(
                Intent(context, BrowserCaptureActivity::class.java).putExtra(EXTRA_URL, url)
            )
        }
    }

    private lateinit var web: WebView
    private lateinit var status: TextView
    private lateinit var bar: ProgressBar

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val handler = Handler(Looper.getMainLooper())

    private var pageUrl = ""
    private var busy = false
    private var finished = false
    private val tried = HashSet<String>()

    private val pollJs = """
        (function(){
          var v=document.querySelector('video');
          if(!v) return '';
          try{ v.muted=true; var p=v.play(); if(p&&p.catch)p.catch(function(){}); }catch(e){}
          return v.currentSrc||v.src||'';
        })()
    """.trimIndent()

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (finished) return
            if (!busy) {
                web.evaluateJavascript(pollJs) { raw ->
                    val src = raw?.trim('"')?.replace("\\u0026", "&")?.replace("\\/", "/").orEmpty()
                    if (src.startsWith("http")) onCandidate(src)
                }
            }
            handler.postDelayed(this, 1500)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        pageUrl = intent.getStringExtra(EXTRA_URL).orEmpty()
        if (pageUrl.isBlank()) {
            finish()
            return
        }

        val density = resources.displayMetrics.density
        fun dp(v: Int) = (v * density).toInt()

        status = TextView(this).apply {
            text = "افتح الفيديو في الصفحة وسيتم التقاطه وتنزيله تلقائياً"
            textSize = 14f
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(10), dp(12), dp(6))
        }
        bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
            setPadding(dp(12), 0, dp(12), dp(10))
        }
        web = WebView(this)

        val bottom = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(status)
            addView(bar)
        }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(bottom, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            ))
        }
        setContentView(FrameLayout(this).apply { addView(root) })

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            userAgentString = MOBILE_UA
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(web, true)
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView, request: WebResourceRequest
            ): WebResourceResponse? {
                val u = request.url.toString()
                if (looksLikeVideo(u)) handler.post { onCandidate(u) }
                return null
            }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                if (!busy && !finished) setStatus("جارٍ تحميل الصفحة...", true)
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (!busy && !finished) {
                    setStatus("شغّل الفيديو في الصفحة إن لم يبدأ، وسيتم تنزيله تلقائياً", true)
                }
            }
        }
        web.loadUrl(pageUrl)
        handler.postDelayed(pollRunnable, 2000)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    finished -> finish()
                    busy -> confirmExit()
                    web.canGoBack() -> web.goBack()
                    else -> confirmExit()
                }
            }
        })
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        scope.cancel()
        web.destroy()
        super.onDestroy()
    }

    private fun confirmExit() {
        MaterialAlertDialogBuilder(this)
            .setTitle("لم يكتمل التنزيل بعد")
            .setMessage("إذا خرجت الآن فلن يُحفظ الفيديو. هل تريد الخروج؟")
            .setPositiveButton("البقاء", null)
            .setNegativeButton("خروج بدون تنزيل") { _, _ ->
                finished = true
                finish()
            }
            .show()
    }

    private fun setStatus(text: String, indeterminate: Boolean, percent: Int = 0) {
        status.text = text
        bar.visibility = View.VISIBLE
        if (indeterminate) {
            bar.isIndeterminate = true
        } else {
            bar.isIndeterminate = false
            bar.progress = percent
        }
    }

    // ---------- التقاط الرابط ----------

    private fun looksLikeVideo(url: String): Boolean {
        val l = url.lowercase(Locale.ROOT)
        if (!l.startsWith("http")) return false
        if (l.contains(".m3u8") || l.contains(".mpd") || l.contains(".m4s")) return false
        val path = l.substringBefore('?')
        return path.endsWith(".mp4") || path.endsWith(".webm") || path.endsWith(".mov") ||
            path.endsWith(".m4v") || l.contains("mime_type=video")
    }

    /** يزيل معاملات تقطيع البايتات (فيسبوك) ليكون الرابط للملف كاملاً. */
    private fun cleanUrl(url: String): String {
        val uri = Uri.parse(url)
        val names = uri.queryParameterNames
        if (names.none { it == "bytestart" || it == "byteend" }) return url
        val b = uri.buildUpon().clearQuery()
        names.filter { it != "bytestart" && it != "byteend" }.forEach { n ->
            uri.getQueryParameters(n).forEach { v -> b.appendQueryParameter(n, v) }
        }
        return b.build().toString()
    }

    private fun onCandidate(raw: String) {
        if (busy || finished) return
        val url = cleanUrl(raw)
        if (!tried.add(url)) return
        busy = true
        setStatus("تم العثور على الفيديو، جارٍ التنزيل...", true)
        scope.launch {
            val saved = try {
                withContext(Dispatchers.IO) { fetchAndSave(url) }
            } catch (e: Exception) {
                null
            }
            if (saved != null) {
                onSuccess(saved)
            } else {
                busy = false
                setStatus("لم ينجح هذا الرابط، شغّل الفيديو وسنحاول مجدداً...", true)
            }
        }
    }

    private fun fetchAndSave(url: String): SavedMedia? {
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 20000
            readTimeout = 30000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", MOBILE_UA)
            setRequestProperty("Referer", pageUrl)
            CookieManager.getInstance().getCookie(url)?.let { setRequestProperty("Cookie", it) }
        }
        val dir = File(cacheDir, "dl_tmp/browser").apply { mkdirs() }
        val ext = when {
            url.substringBefore('?').lowercase(Locale.ROOT).endsWith(".webm") -> "webm"
            else -> "mp4"
        }
        val file = File(dir, "video_${System.currentTimeMillis()}.$ext")
        try {
            if (conn.responseCode !in 200..299) return null
            val type = conn.contentType?.lowercase(Locale.ROOT).orEmpty()
            if (type.startsWith("text/") || type.startsWith("image/")) return null
            val total = conn.contentLengthLong
            var read = 0L
            var lastPct = -1
            conn.inputStream.use { input ->
                file.outputStream().use { out ->
                    val buf = ByteArray(32 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        read += n
                        if (total > 0) {
                            val pct = ((read * 100) / total).toInt().coerceIn(0, 100)
                            if (pct != lastPct) {
                                lastPct = pct
                                handler.post { setStatus("جارٍ التنزيل... $pct%", false, pct) }
                            }
                        }
                    }
                }
            }
            if (file.length() < MIN_VIDEO_BYTES) return null
            handler.post { setStatus("جارٍ الحفظ...", true) }
            val uri = MediaResolver.saveToPublic(applicationContext, file, MediaKind.VIDEO)
            return SavedMedia(uri, file.name, MediaKind.VIDEO)
        } finally {
            conn.disconnect()
            file.delete()
        }
    }

    private fun onSuccess(saved: SavedMedia) {
        finished = true
        handler.removeCallbacks(pollRunnable)
        runCatching { web.onPause() }
        setStatus("تم تنزيل الفيديو بنجاح", false, 100)
        MaterialAlertDialogBuilder(this)
            .setTitle("اكتمل التنزيل")
            .setMessage("تم حفظ الفيديو في Movies/Tanzeelati")
            .setCancelable(false)
            .setPositiveButton("فتح الفيديو") { _, _ ->
                runCatching {
                    startActivity(
                        Intent(Intent.ACTION_VIEW)
                            .setDataAndType(saved.uri, "video/*")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    )
                }
                finish()
            }
            .setNegativeButton("إغلاق") { _, _ -> finish() }
            .show()
    }
}
