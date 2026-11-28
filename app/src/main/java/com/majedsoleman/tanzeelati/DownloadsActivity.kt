package com.majedsoleman.tanzeelati

import android.content.ActivityNotFoundException
import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.majedsoleman.tanzeelati.databinding.ActivityDownloadsBinding
import com.majedsoleman.tanzeelati.databinding.ItemDownloadBinding
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class DownloadsActivity : AppCompatActivity() {

    private lateinit var binding: ActivityDownloadsBinding
    private lateinit var repository: VideoRepository
    private lateinit var adapter: DownloadsAdapter

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val handler = Handler(Looper.getMainLooper())
    private val autoRefresh = Runnable { refresh() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityDownloadsBinding.inflate(layoutInflater)
        setContentView(binding.root)

        repository = VideoRepository(this)
        adapter = DownloadsAdapter(
            repository,
            onOpen = { openVideo(it) },
            onShare = { shareVideo(it) },
            onDelete = { confirmDelete(it) }
        )
        binding.recycler.layoutManager = LinearLayoutManager(this)
        binding.recycler.adapter = adapter

        binding.btnBack.setOnClickListener { finish() }
        binding.btnRefresh.setOnClickListener { refresh() }
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    override fun onPause() {
        handler.removeCallbacks(autoRefresh)
        super.onPause()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        scope.cancel()
        super.onDestroy()
    }

    private fun refresh() {
        handler.removeCallbacks(autoRefresh)
        scope.launch {
            val items = repository.listVideos()
            adapter.submit(items)
            binding.tvEmpty.visibility = if (items.isEmpty()) View.VISIBLE else View.GONE
            binding.recycler.visibility = if (items.isEmpty()) View.GONE else View.VISIBLE
            if (items.any { it.isInProgress }) {
                handler.postDelayed(autoRefresh, 1500)
            }
        }
    }

    private fun openVideo(item: VideoItem) {
        val uri = repository.contentUriFor(item.id)
        if (uri == null) {
            toast("الملف غير متاح")
            return
        }
        val intent = Intent(Intent.ACTION_VIEW)
            .setDataAndType(uri, "video/*")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try {
            startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            toast("لا يوجد تطبيق لتشغيل الفيديو")
        }
    }

    private fun shareVideo(item: VideoItem) {
        val uri = repository.contentUriFor(item.id)
        if (uri == null) {
            toast("الملف غير متاح")
            return
        }
        val send = Intent(Intent.ACTION_SEND)
            .setType("video/*")
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        startActivity(Intent.createChooser(send, "مشاركة الفيديو"))
    }

    private fun confirmDelete(item: VideoItem) {
        MaterialAlertDialogBuilder(this)
            .setTitle("حذف الفيديو")
            .setMessage("هل تريد حذف \"${item.title}\" من الجهاز؟")
            .setPositiveButton("حذف") { _, _ ->
                scope.launch {
                    val ok = repository.delete(item.id)
                    toast(if (ok) "تم الحذف" else "تعذر الحذف")
                    refresh()
                }
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
}

class DownloadsAdapter(
    private val repository: VideoRepository,
    private val onOpen: (VideoItem) -> Unit,
    private val onShare: (VideoItem) -> Unit,
    private val onDelete: (VideoItem) -> Unit
) : RecyclerView.Adapter<DownloadsAdapter.Holder>() {

    private var items: List<VideoItem> = emptyList()

    fun submit(newItems: List<VideoItem>) {
        items = newItems
        notifyDataSetChanged()
    }

    class Holder(val b: ItemDownloadBinding) : RecyclerView.ViewHolder(b.root)

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): Holder =
        Holder(ItemDownloadBinding.inflate(LayoutInflater.from(parent.context), parent, false))

    override fun getItemCount(): Int = items.size

    override fun onBindViewHolder(holder: Holder, position: Int) {
        val item = items[position]
        val b = holder.b
        val ctx = b.root.context

        b.tvTitle.text = item.title
        b.tvInfo.text = "${repository.formatSize(item.sizeBytes)}  •  ${repository.formatDate(item.dateMillis)}"
        b.tvStatus.text = repository.statusLabel(item)
        val color = when {
            item.isSuccessful -> R.color.success_green
            item.isFailed -> R.color.error_red
            else -> R.color.blue_primary
        }
        b.tvStatus.setTextColor(ContextCompat.getColor(ctx, color))

        val ready = if (item.isSuccessful) View.VISIBLE else View.GONE
        b.btnOpen.visibility = ready
        b.btnShare.visibility = ready
        b.btnOpen.setOnClickListener { onOpen(item) }
        b.btnShare.setOnClickListener { onShare(item) }
        b.btnDelete.setOnClickListener { onDelete(item) }
    }
}
