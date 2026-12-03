package com.majedsoleman.tanzeelati

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.resume

/** رابط فيديو مباشر التقطناه من متصفح، مع ما يلزم لتنزيله بنفس الجلسة. */
data class CapturedMedia(
    val url: String,
    val cookie: String?,
    val referer: String
)

/**
 * التقاط رابط الفيديو الحقيقي من صفحة المنشور بمتصفح مخفي (بدون أي واجهة)،
 * ثم يُسلَّم الرابط لمحرك التنزيل ليعطي نفس الصيغة/الدقة المطلوبة.
 * الدوال المساعدة مشتركة مع المتصفح الظاهر BrowserCaptureActivity.
 */
object MediaCapture {

    const val MOBILE_UA =
        "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 " +
            "(KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36"

    /** يشغّل الفيديو إن وُجد، ويقرأ رابطه من العنصر أو من بيانات الصفحة (video_url). */
    val pollJs = """
        (function(){
          try{
            var v=document.querySelector('video');
            if(v){
              try{ v.muted=true; var p=v.play(); if(p&&p.catch)p.catch(function(){}); }catch(e){}
              var s=v.currentSrc||v.src||'';
              if(s&&s.indexOf('http')===0) return s;
            }
            var h=document.documentElement.innerHTML;
            var m=h.match(/"video_url"\s*:\s*"([^"]+)"/)||h.match(/"playable_url(?:_quality_hd)?"\s*:\s*"([^"]+)"/)||h.match(/<source[^>]+src="([^"]+)"/);
            if(m) return m[1].replace(/\\u0026/g,'&').replace(/\\\//g,'/').replace(/&amp;/g,'&');
          }catch(e){}
          return '';
        })()
    """.trimIndent()

    /** نتيجة evaluateJavascript تأتي ككلمة بين علامتي اقتباس مع هروب. */
    fun parseJsResult(raw: String?): String =
        raw?.trim()?.trim('"')?.replace("\\u0026", "&")?.replace("\\/", "/").orEmpty()

    /** انستغرام: صفحة /embed/ العامة تشغّل الفيديو بدون تسجيل دخول ولا تحويل للتطبيق. */
    fun startUrl(url: String): String {
        val m = Regex(
            """https?://(?:www\.)?instagram\.com/(?:[\w.]+/)?(reel|reels|p|tv)/([\w-]+)""",
            RegexOption.IGNORE_CASE
        ).find(url) ?: return url
        val type = m.groupValues[1].lowercase(Locale.ROOT).let { if (it == "reels") "reel" else it }
        return "https://www.instagram.com/$type/${m.groupValues[2]}/embed/"
    }

    fun looksLikeVideo(url: String): Boolean {
        val l = url.lowercase(Locale.ROOT)
        if (!l.startsWith("http")) return false
        if (l.contains(".m3u8") || l.contains(".mpd") || l.contains(".m4s")) return false
        val path = l.substringBefore('?')
        return path.endsWith(".mp4") || path.endsWith(".webm") || path.endsWith(".mov") ||
            path.endsWith(".m4v") || l.contains("mime_type=video")
    }

    /** يزيل معاملات تقطيع البايتات (فيسبوك) ليكون الرابط للملف كاملاً. */
    fun cleanUrl(url: String): String {
        val uri = Uri.parse(url)
        val names = uri.queryParameterNames
        if (names.none { it == "bytestart" || it == "byteend" }) return url
        val b = uri.buildUpon().clearQuery()
        names.filter { it != "bytestart" && it != "byteend" }.forEach { n ->
            uri.getQueryParameters(n).forEach { v -> b.appendQueryParameter(n, v) }
        }
        return b.build().toString()
    }

    // ---------- الالتقاط المخفي ----------

    private val cache = ConcurrentHashMap<String, Pair<Long, CapturedMedia>>()
    private const val CACHE_MS = 120_000L

    /**
     * يلتقط رابط الفيديو بمتصفح غير ظاهر. يرجع null إن لم يجد شيئاً خلال المهلة.
     * يُستدعى من أي خيط، وينفّذ عمل الـ WebView على الخيط الرئيسي.
     */
    @SuppressLint("SetJavaScriptEnabled")
    suspend fun capture(
        context: Context,
        pageUrl: String,
        timeoutMs: Long = 35_000
    ): CapturedMedia? {
        cache[pageUrl]?.let { (at, c) ->
            if (SystemClock.elapsedRealtime() - at < CACHE_MS) return c
        }
        val appContext = context.applicationContext
        val result = withContext(Dispatchers.Main) {
            withTimeoutOrNull(timeoutMs) {
                suspendCancellableCoroutine<CapturedMedia?> { cont ->
                    val handler = Handler(Looper.getMainLooper())
                    val web = try {
                        WebView(appContext)
                    } catch (e: Throwable) {
                        cont.resume(null)
                        return@suspendCancellableCoroutine
                    }
                    var done = false
                    val seen = HashSet<String>()

                    fun finish(c: CapturedMedia?) {
                        if (done) return
                        done = true
                        handler.removeCallbacksAndMessages(null)
                        runCatching {
                            web.stopLoading()
                            web.destroy()
                        }
                        if (cont.isActive) cont.resume(c)
                    }

                    fun candidate(raw: String) {
                        if (done) return
                        val u = cleanUrl(raw)
                        if (!looksLikeVideo(u) && !u.startsWith("http")) return
                        if (!seen.add(u)) return
                        finish(CapturedMedia(u, CookieManager.getInstance().getCookie(u), pageUrl))
                    }

                    web.settings.apply {
                        javaScriptEnabled = true
                        domStorageEnabled = true
                        mediaPlaybackRequiresUserGesture = false
                        userAgentString = MOBILE_UA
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
                            if (looksLikeVideo(u)) handler.post { candidate(u) }
                            return null
                        }

                        override fun shouldOverrideUrlLoading(
                            view: WebView, request: WebResourceRequest
                        ): Boolean {
                            val s = request.url.scheme?.lowercase(Locale.ROOT).orEmpty()
                            return s != "http" && s != "https"
                        }

                        override fun onPageStarted(view: WebView, url: String, f: Bitmap?) = Unit
                    }

                    val poll = object : Runnable {
                        override fun run() {
                            if (done) return
                            web.evaluateJavascript(pollJs) { raw ->
                                val src = parseJsResult(raw)
                                if (src.startsWith("http")) candidate(src)
                            }
                            handler.postDelayed(this, 1000)
                        }
                    }

                    cont.invokeOnCancellation { handler.post { finish(null) } }
                    val first = startUrl(pageUrl)
                    web.loadUrl(first)
                    handler.postDelayed(poll, 1500)
                    // إن لم نلتقط شيئاً من صفحة الـ embed نجرّب الرابط الأصلي
                    if (first != pageUrl) {
                        handler.postDelayed({ if (!done) web.loadUrl(pageUrl) }, 12_000)
                    }
                }
            }
        }
        if (result != null) cache[pageUrl] = SystemClock.elapsedRealtime() to result
        return result
    }
}
