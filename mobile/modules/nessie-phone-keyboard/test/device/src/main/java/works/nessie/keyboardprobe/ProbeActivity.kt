package works.nessie.keyboardprobe

import android.Manifest
import android.app.Activity
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import expo.modules.nessiephonekeyboard.PhoneKeyboard

/** Physical transport qualification only; this is not the shipping dictation UI. */
class ProbeActivity : Activity() {
    private lateinit var keyboard: PhoneKeyboard
    private val handler = Handler(android.os.Looper.getMainLooper())
    private lateinit var state: TextView
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        keyboard = PhoneKeyboard(this)
        val body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(32, 64, 32, 32) }
        setContentView(ScrollView(this).apply { addView(body) })
        state = TextView(this); body.addView(state)
        fun button(label: String, action: () -> Unit) {
            body.addView(Button(this).apply { text = label; setOnClickListener {
                try { action() } catch (error: Exception) { state.text = error.message }
            } })
        }
        button("1. Allow nearby devices") {
            if (Build.VERSION.SDK_INT >= 31) requestPermissions(arrayOf(Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_ADVERTISE), 1)
        }
        button("2. Start HID keyboard") { keyboard.start() }
        button("3. Make visible") { keyboard.discover(this, 38417) }
        val devices = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }; body.addView(devices)
        button("4. List approved computers") {
            devices.removeAllViews()
            @Suppress("UNCHECKED_CAST")
            val targets = keyboard.status()["devices"] as List<Map<String, String>>
            targets.forEach { target -> devices.addView(Button(this).apply {
                text = target["name"]; setOnClickListener { keyboard.connect(target.getValue("id")) }
            }) }
        }
        val input = EditText(this).apply { setText("Nessie HID AaZz 09 !@#$%^&*() []{};:'\",.<>/?\\|`~ -_=+") }; body.addView(input)
        button("5. Type (US layout, Caps off)") {
            @Suppress("UNCHECKED_CAST")
            val destination = keyboard.status()["destination"] as? Map<String, String> ?: error("Select a computer")
            keyboard.send(destination.getValue("id"), input.text.toString(), false, true, keyboard.status()["connection"] as Int) {
                state.text = it ?: "Reports sent; inspect the target app"
            }
        }
        button("Cancel") { keyboard.cancel() }; button("Disconnect") { keyboard.disconnect() }
        val refresh = object : Runnable {
            override fun run() {
                try { title = keyboard.status()["phase"].toString(); state.text = keyboard.status().toString() } catch (_: Exception) { }
                handler.postDelayed(this, 1000)
            }
        }
        handler.post(refresh)
    }
    override fun onPause() { keyboard.stop(); super.onPause() }
    override fun onDestroy() { handler.removeCallbacksAndMessages(null); keyboard.stop(); super.onDestroy() }
}
