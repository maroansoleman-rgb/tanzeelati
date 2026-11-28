package com.majedsoleman.tanzeelati

import android.net.Uri
import java.util.Locale

enum class Platform(val displayName: String) {
    INSTAGRAM("Instagram"),
    TIKTOK("TikTok"),
    FACEBOOK("Facebook"),
    YOUTUBE("YouTube"),
    TWITTER("X / Twitter"),
    PINTEREST("Pinterest"),
    TELEGRAM("Telegram"),
    DIRECT_FILE("ملف فيديو مباشر"),
    DIRECT_IMAGE("صورة مباشرة"),
    UNKNOWN("غير معروف")
}

data class LinkAnalysis(
    val url: String?,
    val platform: Platform,
    val isDirectFile: Boolean,
    val message: String,
    /** رابط منصة تواصل يمكن استخراج الفيديو منه عبر خيارات الصيغة. */
    val isResolvable: Boolean = false
)

object PlatformDetector {

    private val urlRegex = Regex("""https?://[^\s<>"']+""", RegexOption.IGNORE_CASE)
    private val ipv4Regex = Regex("""^\d{1,3}(\.\d{1,3}){3}$""")

    val videoExtensions = setOf("mp4", "webm", "mov", "m4v", "3gp")
    val imageExtensions = setOf("jpg", "jpeg", "png", "webp", "gif")

    /** يستخرج أول رابط http/https من نص المشاركة. */
    fun extractUrl(text: String?): String? {
        if (text.isNullOrBlank()) return null
        val match = urlRegex.find(text) ?: return null
        return match.value.trimEnd('.', ',', ')', ']', '!', '?', ';')
    }

    /** يرفض الروابط الخطيرة: غير http/https، عناوين محلية، شبكات داخلية. */
    fun isSafeUrl(url: String): Boolean {
        val uri = try {
            Uri.parse(url)
        } catch (e: Exception) {
            return false
        }
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") return false
        val host = uri.host?.lowercase(Locale.ROOT) ?: return false
        if (host == "localhost" || host.endsWith(".local")) return false
        if (host.contains(":") || host.startsWith("[")) return false
        if (ipv4Regex.matches(host) && isPrivateIpv4(host)) return false
        return true
    }

    private fun isPrivateIpv4(host: String): Boolean {
        val p = host.split(".").mapNotNull { it.toIntOrNull() }
        if (p.size != 4 || p.any { it !in 0..255 }) return true
        return p[0] == 0 || p[0] == 10 || p[0] == 127 ||
            (p[0] == 169 && p[1] == 254) ||
            (p[0] == 172 && p[1] in 16..31) ||
            (p[0] == 192 && p[1] == 168)
    }

    fun isDirectVideoUrl(url: String): Boolean {
        val path = try {
            Uri.parse(url).path?.lowercase(Locale.ROOT)
        } catch (e: Exception) {
            null
        } ?: return false
        val ext = path.substringAfterLast('.', "")
        return ext in videoExtensions
    }

    fun isDirectImageUrl(url: String): Boolean {
        val path = try {
            Uri.parse(url).path?.lowercase(Locale.ROOT)
        } catch (e: Exception) {
            null
        } ?: return false
        return path.substringAfterLast('.', "") in imageExtensions
    }

    private fun hostMatches(host: String, vararg domains: String): Boolean =
        domains.any { host == it || host.endsWith(".$it") }

    fun detect(url: String): Platform {
        if (isDirectVideoUrl(url)) return Platform.DIRECT_FILE
        if (isDirectImageUrl(url)) return Platform.DIRECT_IMAGE
        val host = try {
            Uri.parse(url).host?.lowercase(Locale.ROOT)
        } catch (e: Exception) {
            null
        } ?: return Platform.UNKNOWN
        return when {
            hostMatches(host, "instagram.com", "instagr.am") -> Platform.INSTAGRAM
            hostMatches(host, "tiktok.com") -> Platform.TIKTOK
            hostMatches(host, "facebook.com", "fb.watch", "fb.com") -> Platform.FACEBOOK
            hostMatches(host, "youtube.com", "youtu.be") -> Platform.YOUTUBE
            hostMatches(host, "twitter.com", "x.com", "t.co") -> Platform.TWITTER
            hostMatches(host, "pinterest.com", "pin.it") -> Platform.PINTEREST
            hostMatches(host, "t.me", "telegram.me", "telegram.org") -> Platform.TELEGRAM
            else -> Platform.UNKNOWN
        }
    }

    /** التحليل الكامل: استخراج، تحقق، كشف المنصة، ورسالة واضحة للمستخدم. */
    fun analyze(text: String?): LinkAnalysis {
        val url = extractUrl(text)
            ?: return LinkAnalysis(null, Platform.UNKNOWN, false, "لم يتم العثور على رابط صالح.")

        if (!isSafeUrl(url)) {
            return LinkAnalysis(null, Platform.UNKNOWN, false, "هذا الرابط غير آمن أو غير مدعوم.")
        }

        val platform = detect(url)
        if (platform == Platform.DIRECT_IMAGE) {
            return LinkAnalysis(
                url, platform, false,
                "تم العثور على رابط صورة مباشر. اختر التنزيل.",
                isResolvable = true
            )
        }
        return if (platform == Platform.DIRECT_FILE) {
            LinkAnalysis(url, platform, true, "تم العثور على ملف فيديو مباشر. يمكنك تنزيله.")
        } else {
            if (platform == Platform.UNKNOWN) {
                LinkAnalysis(
                    url, platform, false,
                    "هذا الموقع غير مدعوم حالياً. يمكنك تنزيل روابط ملفات الفيديو المباشرة أو روابط المنصات المدعومة."
                )
            } else {
                LinkAnalysis(
                    url, platform, false,
                    "تم التعرف على رابط من ${platform.displayName}. اختر الصيغة المناسبة للتنزيل.",
                    isResolvable = true
                )
            }
        }
    }
}
