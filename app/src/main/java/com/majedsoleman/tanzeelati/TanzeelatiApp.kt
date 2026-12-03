package com.majedsoleman.tanzeelati

import android.app.Application
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class TanzeelatiApp : Application() {

    override fun onCreate() {
        super.onCreate()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                YoutubeDL.getInstance().init(this@TanzeelatiApp)
                FFmpeg.getInstance().init(this@TanzeelatiApp)
                MediaResolver.initError = null
                MediaResolver.ready = true
            } catch (e: Throwable) {
                // Throwable لأن أخطاء المكتبات الأصلية (UnsatisfiedLinkError) ليست Exception
                MediaResolver.initError = e.message ?: e.javaClass.simpleName
                MediaResolver.ready = false
                return@launch
            }
            // المنصات تغيّر طريقتها كثيراً، فنحدّث المستخرج في الخلفية
            // والتنزيل ينتظر انتهاء التحديث حتى لا يتعارض معه
            MediaResolver.updating = true
            try {
                // NIGHTLY يصله إصلاح المنصات أسرع بكثير من STABLE
                YoutubeDL.getInstance().updateYoutubeDL(
                    this@TanzeelatiApp, YoutubeDL.UpdateChannel.NIGHTLY
                )
                MediaResolver.updateError = null
            } catch (e: Throwable) {
                MediaResolver.updateError = e.message ?: e.javaClass.simpleName
            } finally {
                MediaResolver.updating = false
            }
        }
    }
}
