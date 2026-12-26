package expo.modules.nessiedictation

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.inputmethodservice.InputMethodService
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.WindowInsets
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Records and transcribes inside the keyboard with the shared engine and core,
 * so each dictation reaches the same history the app shows. The keyboard
 * cannot ask for the microphone; it opens the app for that and for setup.
 */
class DictationKeyboard : InputMethodService() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var executor: ExecutorService
    private lateinit var dictation: KeyboardDictation
    private var surface: LinearLayout? = null
    private var meter: ProgressBar? = null
    private var clock: TextView? = null
    private var recordingSince = 0L
    private var notice: Int? = null

    override fun onCreate() {
        super.onCreate()
        executor = Executors.newSingleThreadExecutor()
        dictation = KeyboardDictation(
            capture = KeyboardRecorder(), sessions = CoreSessions(filesDir),
            preload = { DictationEngine.load(filesDir) },
            transcribe = { DictationEngine.transcribe(filesDir, it) },
            background = { executor.execute(it) }, main = { handler.post(it) }, listener = events,
        )
    }

    override fun onCreateInputView(): View = LinearLayout(this).also {
        it.orientation = LinearLayout.VERTICAL
        val gutter = (8 * resources.displayMetrics.density).toInt()
        it.setPadding(gutter, gutter, gutter, gutter)
        // Edge-to-edge windows draw the navigation bar over the keyboard; keep the bottom row above it.
        it.setOnApplyWindowInsetsListener { view, insets ->
            val bottom = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                insets.getInsets(WindowInsets.Type.navigationBars()).bottom
            } else @Suppress("DEPRECATION") insets.systemWindowInsetBottom
            view.setPadding(gutter, gutter, gutter, gutter + bottom)
            insets
        }
        surface = it; render()
    }

    override fun onStartInputView(info: EditorInfo?, restarting: Boolean) {
        super.onStartInputView(info, restarting); notice = null; render()
    }

    override fun onFinishInputView(finishingInput: Boolean) { dictation.cancel(); super.onFinishInputView(finishingInput) }

    override fun onWindowHidden() {
        dictation.cancel()
        if (dictation.phase == KeyboardDictation.Phase.IDLE && DictationEngine.loaded) {
            executor.execute { DictationEngine.evict() }
        }
        super.onWindowHidden()
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= TRIM_MEMORY_UI_HIDDEN && dictation.phase == KeyboardDictation.Phase.IDLE && DictationEngine.loaded) {
            executor.execute { DictationEngine.evict() }
        }
    }

    override fun onDestroy() {
        dictation.cancel()
        if (DictationEngine.loaded) executor.execute { DictationEngine.evict() }
        executor.shutdown()
        surface = null; meter = null; clock = null
        super.onDestroy()
    }

    private val events = object : KeyboardDictation.Listener {
        override fun phase(phase: KeyboardDictation.Phase) {
            if (phase != KeyboardDictation.Phase.IDLE) notice = null
            if (phase == KeyboardDictation.Phase.RECORDING) recordingSince = SystemClock.elapsedRealtime()
            render()
        }

        override fun level(level: Float) {
            meter?.progress = (level * 100).toInt()
            clock?.text = elapsed(SystemClock.elapsedRealtime() - recordingSince)
        }

        override fun commit(text: String) { currentInputConnection?.commitText(text, 1); render() }

        override fun failed(failure: KeyboardDictation.Failure) {
            notice = when (failure) {
                KeyboardDictation.Failure.MICROPHONE -> R.string.nessie_microphone_busy
                KeyboardDictation.Failure.UNAVAILABLE -> R.string.nessie_unavailable
                KeyboardDictation.Failure.TRANSCRIPTION -> R.string.nessie_failed
            }
            render()
        }
    }

    private fun openApp(microphone: Boolean = false) {
        // Each app built with this keyboard owns its own scheme (plugins/with-dictation-keyboard.js).
        val scheme = packageManager.getApplicationInfo(packageName, PackageManager.GET_META_DATA)
            .metaData?.getString("works.nessie.app-scheme") ?: return
        val query = if (microphone) "?request=microphone" else ""
        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("$scheme://dictation$query"))
            .setPackage(packageName).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    /** Null when the core is readable; otherwise the app has never set it up. */
    private fun settings(): JSONObject? = try { JSONObject(DictationCore.settings(DictationCore.database(filesDir))) }
        catch (_: Exception) { null }

    private fun render() {
        val layout = surface ?: return
        layout.removeAllViews(); meter = null; clock = null
        fun text(id: Int) = layout.addView(TextView(this).apply { setText(id); setPadding(0, 4, 0, 4) })
        fun button(title: String, enabled: Boolean = true, action: () -> Unit) =
            layout.addView(Button(this).apply { text = title; isEnabled = enabled; setOnClickListener { action() } })
        // Password fields have no dictation and no transcript suggestions.
        val variation = currentInputEditorInfo?.inputType?.and(0xfff)
        val password = variation in listOf(0x81, 0x91, 0xe1, 0x12)
        val settings = settings()
        if (!password) {
            val installed = DictationModel.installed(DictationModel.directory(filesDir))
            when {
                !installed || settings?.optBoolean("enabled") != true -> {
                    text(R.string.nessie_setup_hint)
                    button(getString(R.string.nessie_setup)) { openApp() }
                }
                checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED -> {
                    text(R.string.nessie_microphone_hint)
                    button(getString(R.string.nessie_microphone)) { openApp(microphone = true) }
                }
                else -> renderDictation(layout, ::text, ::button)
            }
            notice?.let { text(it) }
            renderHistory(settings, ::text, ::button)
        }
        layout.addView(LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            fun key(title: String, label: Int, weight: Float, action: () -> Unit) = addView(Button(context).apply {
                text = title; contentDescription = getString(label); setOnClickListener { action() }
            }, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, weight))
            key("🌐", R.string.nessie_next_keyboard, 1f) {
                (getSystemService(INPUT_METHOD_SERVICE) as InputMethodManager).showInputMethodPicker()
            }
            key("␣", R.string.nessie_space, 3f) { currentInputConnection?.commitText(" ", 1) }
            key("⌫", R.string.nessie_delete, 1f) { currentInputConnection?.deleteSurroundingText(1, 0) }
        })
    }

    private fun renderDictation(layout: LinearLayout, text: (Int) -> Unit, button: (String, Boolean, () -> Unit) -> Unit) {
        when (dictation.phase) {
            KeyboardDictation.Phase.IDLE -> button(getString(R.string.nessie_dictate), true) { dictation.toggle() }
            KeyboardDictation.Phase.RECORDING -> {
                text(R.string.nessie_listening)
                clock = TextView(this).apply {
                    setText(elapsed(SystemClock.elapsedRealtime() - recordingSince)); setPadding(0, 4, 0, 4)
                }
                layout.addView(clock)
                meter = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
                    max = 100; contentDescription = getString(R.string.nessie_level)
                }
                layout.addView(meter)
                button(getString(R.string.nessie_stop), true) { dictation.toggle() }
                button(getString(R.string.nessie_cancel), true) { dictation.cancel() }
            }
            KeyboardDictation.Phase.TRANSCRIBING -> {
                button(getString(R.string.nessie_transcribing), false) { }
                button(getString(R.string.nessie_cancel), true) { dictation.cancel() }
            }
        }
    }

    private fun renderHistory(settings: JSONObject?, text: (Int) -> Unit, button: (String, Boolean, () -> Unit) -> Unit) {
        if (settings == null || dictation.phase != KeyboardDictation.Phase.IDLE) return
        if (!settings.optBoolean("retainHistory")) { text(R.string.nessie_history_off); return }
        try {
            val rows = JSONArray(DictationCore.history(DictationCore.database(filesDir)))
            for (i in 0 until minOf(3, rows.length())) {
                val value = rows.getJSONObject(i).getString("text")
                button(value, true) { currentInputConnection?.commitText(value, 1) }
            }
        } catch (_: Exception) { button(getString(R.string.nessie_open), true) { openApp() } }
    }
}
