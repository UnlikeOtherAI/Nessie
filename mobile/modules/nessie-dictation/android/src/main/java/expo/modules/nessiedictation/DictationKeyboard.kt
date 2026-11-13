package expo.modules.nessiedictation

import android.content.Intent
import android.inputmethodservice.InputMethodService
import android.net.Uri
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import org.json.JSONArray
import java.io.File

class DictationKeyboard : InputMethodService() {
    private var surface: LinearLayout? = null
    override fun onCreateInputView(): View = LinearLayout(this).also {
        it.orientation = LinearLayout.VERTICAL; surface = it; render()
    }
    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting); render()
    }
    private fun render() {
        val layout = surface ?: return
        layout.removeAllViews()
        fun button(title: String, action: () -> Unit) {
            layout.addView(Button(this).apply { text = title; setOnClickListener { action() } })
        }
        button(getString(R.string.nessie_dictate)) {
            val scheme = if (packageName == "com.unlikeotherai.dictation") "nessie-dictation" else "nessie"
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$scheme://dictation"))
                .setPackage(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        }
        // Password fields have no transcript suggestions.
        val variation = currentInputEditorInfo?.inputType?.and(0xfff)
        val password = variation in listOf(0x81, 0x91, 0xe1, 0x12)
        if (!password) {
            try {
                val path = File(filesDir, "dictation.sqlite3").absolutePath
                if (!JSONObject(DictationCore.settings(path)).getBoolean("retainHistory")) {
                    layout.addView(TextView(this).apply { text = getString(R.string.nessie_history_off) })
                } else {
                val rows = JSONArray(DictationCore.history(File(filesDir, "dictation.sqlite3").absolutePath))
                for (i in 0 until minOf(3, rows.length())) {
                    val text = rows.getJSONObject(i).getString("text")
                    button(text) { currentInputConnection?.commitText(text, 1) }
                }
                }
            } catch (_: Exception) { button(getString(R.string.nessie_open)) { } }
        }
        button("␣") { currentInputConnection?.commitText(" ", 1) }
        button("⌫") { currentInputConnection?.deleteSurroundingText(1, 0) }
        button("🌐") { (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).showInputMethodPicker() }
    }
}
