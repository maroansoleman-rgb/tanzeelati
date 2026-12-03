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
import android.widget.ImageButton
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.core.content.ContextCompat
import com.google.android.material.button.MaterialButton
import androidx.appcompat.app.AppCompatActivity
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
 * يمكن للمستخدم الخروج في أي وقت.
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
    private lateinit var titleView: TextView
    private lateinit var actionBtn: MaterialButton
    private lateinit var secondaryBtn: MaterialButton
    private var downloadJob: kotlinx.coroutines.Job? = null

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

        // ---- الشريط العلوي: إغلاق + عنوان الموقع + إعادة تحميل ----
        val closeBtn = ImageButton(this).apply {
            setImageResource(android.R.drawable.ic_menu_close_clear_cancel)
            setBackgroundResource(android.R.color.transparent)
            setColorFilter(ContextCompat.getColor(context, R.color.white))
            contentDescription = "إغلاق"
            setOnClickListener { closeScreen() }
        }
        val reloadBtn = ImageButton(this).apply {
            setImageResource(android.R.drawable.ic_popup_sync)
            setBackgroundResource(android.R.color.transparent)
            setColorFilter(ContextCompat.getColor(context, R.color.white))
            contentDescription = "إعادة تحميل"
            setOnClickListener {
                tried.clear()
                busy = false
                web.reload()
            }
        }
        titleView = TextView(this).apply {
            text = runCatching { Uri.parse(pageUrl).host }.getOrNull().orEmpty()
            setTextColor(ContextCompat.getColor(context, R.color.white))
            textSize = 16f
            maxLines = 1
            gravity = Gravity.CENTER_VERTICAL
        }
        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(ContextCompat.getColor(context, R.color.blue_dark))
            setPadding(dp(4), dp(4), dp(4), dp(4))
            addView(closeBtn, LinearLayout.LayoutParams(dp(48), dp(48)))
            addView(titleView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(reloadBtn, LinearLayout.LayoutParams(dp(48), dp(48)))
        }

        // ---- بطاقة الحالة السفلية ----
        status = TextView(this).apply {
            textSize = 15f
            setTextColor(ContextCompat.getColor(context, R.color.text_primary))
            gravity = Gravity.CENTER
        }
        bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            isIndeterminate = true
        }
        actionBtn = MaterialButton(this).apply { visibility = View.GONE }
        secondaryBtn = MaterialButton(
            this, null, com.google.android.material.R.attr.materialButtonOutlinedStyle
        ).apply { visibility = View.GONE }
        val buttons = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            addView(secondaryBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                .apply { marginEnd = dp(8) })
            addView(actionBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ContextCompat.getColor(context, R.color.white))
            elevation = dp(8).toFloat()
            setPadding(dp(16), dp(12), dp(16), dp(12))
            addView(status)
            addView(bar, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            ).apply { topMargin = dp(10); bottomMargin = dp(6) })
            addView(buttons, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            ))
        }
        web = WebView(this)

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(topBar, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            ))
            addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
            addView(card, LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
            ))
        }
        setContentView(FrameLayout(this).apply { addView(root) })
        setStatus("جارٍ تحميل الصفحة...", true)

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

            // المنصات تحاول فتح تطبيقاتها (instagram://, intent://...): نتجاهلها ونبقى في الصفحة
            override fun shouldOverrideUrlLoading(
                view: WebView, request: WebResourceRequest
            ): Boolean {
                val scheme = request.url.scheme?.lowercase(Locale.ROOT).orEmpty()
                return scheme != "http" && scheme != "https"
            }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                if (!busy && !finished) setStatus("جارٍ تحميل الصفحة...", true)
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (!busy && !finished) {
                    setStatus("شغّل الفيديو في الصفحة إن لم يبدأ.\nسيتم التقاطه وتنزيله تلقائياً", true)
                }
            }
        }
        web.loadUrl(startUrl(pageUrl))
        // إن لم نلتقط شيئاً بعد 12 ثانية نجرّب الرابط الأصلي
        if (startUrl(pageUrl) != pageUrl) {
            handler.postDelayed({
                if (!busy && !finished && tried.isEmpty()) web.loadUrl(pageUrl)
            }, 12000)
        }
        handler.postDelayed(pollRunnable, 2000)

        // زر الرجوع: يرجع داخل الصفحة أولاً، ثم يخرج بحرية
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!busy && !finished && web.canGoBack()) web.goBack() else closeScreen()
            }
        })
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        scope.cancel()
        web.destroy()
        super.onDestroy()
    }

    /** الخروج حر دائماً. إن كان تنزيل جارياً يُلغى وننبّه المستخدم. */
    private fun closeScreen() {
        if (busy && !finished) {
            downloadJob?.cancel()
            Toast.makeText(applicationContext, "تم إلغاء التنزيل", Toast.LENGTH_SHORT).show()
        }
        finished = true
        finish()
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
        // الأزرار تظهر فقط في حالتي النجاح والفشل
        actionBtn.visibility = View.GONE
        secondaryBtn.visibility = View.GONE
    }

    // ---------- التقاط الرابط ----------

    /** انستغرام: صفحة /embed/ العامة تشغّل الفيديو بدون تسجيل دخول ولا تحويل للتطبيق. */
    private fun startUrl(url: String): String {
        val m = Regex(
            """https?://(?:www\.)?instagram\.com/(?:[\w.]+/)?(reel|reels|p|tv)/([\w-]+)""",
            RegexOption.IGNORE_CASE
        ).find(url) ?: return url
        val type = m.groupValues[1].lowercase(Locale.ROOT).let { if (it == "reels") "reel" else it }
        return "https://www.instagram.com/$type/${m.groupValues[2]}/embed/"
    }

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
        downloadJob = scope.launch {
            val saved = try {
                withContext(Dispatchers.IO) { fetchAndSave(url) }
            } catch (e: Exception) {
                null
            }
            if (saved != null) {
                onSuccess(saved)
            } else {
                busy = false
                setStatus("لم ينجح هذا الرابط.\nشغّل الفيديو من جديد وسنحاول مجدداً", true)
                actionBtn.apply {
                    text = "إعادة المحاولة"
                    visibility = View.VISIBLE
                    setOnClickListener {
                        tried.clear()
                        web.reload()
                    }
                }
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
        bar.isIndeterminate = false
        bar.progress = 100
        status.text = "تم تنزيل الفيديو بنجاح\nالمكان: Movies/Tanzeelati"
        actionBtn.apply {
            text = "فتح الفيديو"
            visibility = View.VISIBLE
            setOnClickListener {
                runCatching {
                    startActivity(
                        Intent(Intent.ACTION_VIEW)
                            .setDataAndType(saved.uri, "video/*")
                            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    )
                }
                finish()
            }
        }
        secondaryBtn.apply {
            text = "إغلاق"
            visibility = View.VISIBLE
            setOnClickListener { finish() }
        }
    }
}
