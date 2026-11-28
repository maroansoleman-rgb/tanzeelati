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
                MediaResolver.ready = true
                // المنصات تغيّر طريقتها كثيراً، فنحدّث المستخرج في الخلفية
                try {
                    YoutubeDL.getInstance().updateYoutubeDL(
                        this@TanzeelatiApp, YoutubeDL.UpdateChannel.STABLE
                    )
                } catch (_: Exception) {
                }
            } catch (_: Exception) {
                MediaResolver.ready = false
            }
        }
    }
}
