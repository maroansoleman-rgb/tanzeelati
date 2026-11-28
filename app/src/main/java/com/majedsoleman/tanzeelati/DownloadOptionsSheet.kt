package com.majedsoleman.tanzeelati

import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.core.os.bundleOf
import com.google.android.material.bottomsheet.BottomSheetDialogFragment
import com.google.android.material.radiobutton.MaterialRadioButton

/** ورقة سفلية لاختيار الصيغة عند مشاركة رابط من منصة تواصل. */
class DownloadOptionsSheet : BottomSheetDialogFragment() {

    companion object {
        const val RESULT_KEY = "download_option"
        const val DISMISS_KEY = "download_option_dismissed"
        const val EXTRA_OPTION = "option"
        private const val ARG_PLATFORM = "platform"

        fun newInstance(platformName: String) = DownloadOptionsSheet().apply {
            arguments = bundleOf(ARG_PLATFORM to platformName)
        }
    }

    private var selected = DownloadOption.VIDEO_720

    override fun onCreateView(
        inflater: LayoutInflater, container: ViewGroup?, savedInstanceState: Bundle?
    ): View = inflater.inflate(R.layout.sheet_download_options, container, false)

    override fun onViewCreated(view: View, savedInstanceState: Bundle?) {
        selected = savedInstanceState?.getString(EXTRA_OPTION)
            ?.let { runCatching { DownloadOption.valueOf(it) }.getOrNull() }
            ?: Prefs.defaultOption(requireContext())

        view.findViewById<TextView>(R.id.tvSheetPlatform).text =
            arguments?.getString(ARG_PLATFORM).orEmpty()

        val radios = mapOf(
            DownloadOption.AUDIO_FAST to view.findViewById<MaterialRadioButton>(R.id.radioAudioFast),
            DownloadOption.AUDIO_MP3 to view.findViewById<MaterialRadioButton>(R.id.radioAudioMp3),
            DownloadOption.VIDEO_480 to view.findViewById<MaterialRadioButton>(R.id.radioVideo480),
            DownloadOption.VIDEO_720 to view.findViewById<MaterialRadioButton>(R.id.radioVideo720),
            DownloadOption.IMAGE to view.findViewById<MaterialRadioButton>(R.id.radioImage),
            DownloadOption.ALL to view.findViewById<MaterialRadioButton>(R.id.radioAll)
        )
        val rows = mapOf(
            DownloadOption.AUDIO_FAST to R.id.rowAudioFast,
            DownloadOption.AUDIO_MP3 to R.id.rowAudioMp3,
            DownloadOption.VIDEO_480 to R.id.rowVideo480,
            DownloadOption.VIDEO_720 to R.id.rowVideo720,
            DownloadOption.IMAGE to R.id.rowImage,
            DownloadOption.ALL to R.id.rowAll
        )

        fun select(option: DownloadOption) {
            selected = option
            radios.forEach { (opt, radio) -> radio.isChecked = opt == option }
        }
        select(selected)
        rows.forEach { (opt, id) -> view.findViewById<View>(id).setOnClickListener { select(opt) } }

        view.findViewById<View>(R.id.btnSheetDownload).setOnClickListener {
            parentFragmentManager.setFragmentResult(RESULT_KEY, bundleOf(EXTRA_OPTION to selected.name))
            dismiss()
        }
    }

    override fun onDismiss(dialog: android.content.DialogInterface) {
        super.onDismiss(dialog)
        runCatching { parentFragmentManager.setFragmentResult(DISMISS_KEY, Bundle()) }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(EXTRA_OPTION, selected.name)
    }
}
