package com.containerbox.app

import android.os.Bundle
import android.widget.Button
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

/** Starter screen: runs a command in a child process and shows its output. */
class MainActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        val out = findViewById<TextView>(R.id.output)
        findViewById<Button>(R.id.run).setOnClickListener {
            Thread {
                val text = runCatching {
                    val p = ProcessBuilder("sh", "-c", "uname -a; id").redirectErrorStream(true).start()
                    p.inputStream.bufferedReader().readText()
                }.getOrElse { it.toString() }
                runOnUiThread { out.text = text }
            }.start()
        }
    }
}
