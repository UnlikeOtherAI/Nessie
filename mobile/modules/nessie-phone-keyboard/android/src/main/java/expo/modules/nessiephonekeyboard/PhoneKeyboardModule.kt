package expo.modules.nessiephonekeyboard

import android.Manifest
import android.app.Activity
import android.bluetooth.BluetoothDevice
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// controller() is the only constructor path and rejects API < 28 before creating any HID object.
// Lifecycle cleanup can only see a non-null keyboard after that same guard has succeeded.
@android.annotation.SuppressLint("NewApi")
class PhoneKeyboardModule : Module() {
    private var keyboard: PhoneKeyboard? = null
    private val handler = Handler(Looper.getMainLooper())
    private val pairing = PairingTransition()
    private val pairingRequest = 38417
    private var bondWatcher: BroadcastReceiver? = null
    private var foreground = true
    private fun endPairing() {
        pairing.finish()
        bondWatcher?.let { runCatching { appContext.reactContext?.unregisterReceiver(it) } }
        bondWatcher = null
    }
    /** Pairing over: the ordinary rule applies again, so a backgrounded app lets go of the keyboard. */
    private fun settlePairing() {
        endPairing()
        // The system pairing screen closes itself when the bond completes, so give the app a
        // moment to return to the foreground before treating it as having left.
        val generation = pairing.generation
        handler.postDelayed({
            if (generation == pairing.generation && !foreground) shutdown("disconnected")
        }, 2_000)
    }
    /** The computer's bond settling, either way, ends the pairing exception. */
    private fun watchBond(context: Context) {
        val watcher = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                val state = intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.ERROR)
                val previous = intent.getIntExtra(BluetoothDevice.EXTRA_PREVIOUS_BOND_STATE, BluetoothDevice.ERROR)
                if (state == BluetoothDevice.BOND_BONDED
                    || (state == BluetoothDevice.BOND_NONE && previous == BluetoothDevice.BOND_BONDING)) {
                    handler.post { settlePairing() }
                }
            }
        }
        val filter = IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
        if (Build.VERSION.SDK_INT >= 33) context.registerReceiver(watcher, filter, Context.RECEIVER_NOT_EXPORTED)
        else context.registerReceiver(watcher, filter)
        bondWatcher = watcher
    }
    private fun discover() {
        val activity = requireNotNull(appContext.currentActivity)
        check(activity.hasWindowFocus()) { "background" }
        pairing.begin()
        try {
            controller().discover(activity, pairingRequest)
            watchBond(requireNotNull(appContext.reactContext))
        } catch (error: Exception) { endPairing(); throw error }
        val generation = pairing.generation
        // The discoverable window the prompt asks for is 120 s.
        handler.postDelayed({
            // A keyboard in use in the foreground (for example an already-paired computer) stays up.
            if (pairing.expire(generation)) settlePairing()
        }, 120_000)
    }
    private fun controller(): PhoneKeyboard {
        val context = requireNotNull(appContext.reactContext)
        if (Build.VERSION.SDK_INT < 28) error("unsupported")
        if (Build.VERSION.SDK_INT >= 31) {
            check(context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED) { "permission" }
        }
        return keyboard ?: PhoneKeyboard(context).also { keyboard = it }
    }
    private fun shutdown(reason: String = "idle") {
        if (Looper.myLooper() == Looper.getMainLooper()) keyboard?.stop(reason)
        else Handler(Looper.getMainLooper()).post { keyboard?.stop(reason) }
    }
    override fun definition() = ModuleDefinition {
        Name("NessiePhoneKeyboard")
        AsyncFunction("status") { controller().status() }.runOnQueue(Queues.MAIN)
        AsyncFunction("start") {
            check(appContext.currentActivity?.hasWindowFocus() == true) { "background" }
            controller().start()
        }.runOnQueue(Queues.MAIN)
        AsyncFunction("discover") { discover() }.runOnQueue(Queues.MAIN)
        AsyncFunction("connect") { id: String -> controller().connect(id) }.runOnQueue(Queues.MAIN)
        AsyncFunction("send") { id: String, text: String, control: Boolean, confirmed: Boolean, connection: Int, promise: Promise ->
            check(appContext.currentActivity?.hasWindowFocus() == true) { "background" }
            controller().send(id, text, control, confirmed, connection) { error ->
                if (error == null) promise.resolve(null) else promise.reject("keyboard_$error", error, null)
            }
        }.runOnQueue(Queues.MAIN)
        AsyncFunction("cancel") { keyboard?.cancel() }.runOnQueue(Queues.MAIN)
        AsyncFunction("disconnect") { keyboard?.disconnect() }.runOnQueue(Queues.MAIN)
        AsyncFunction("stop") { keyboard?.stop() }.runOnQueue(Queues.MAIN)
        OnActivityEntersBackground { foreground = false; if (pairing.pause()) shutdown("disconnected") }
        OnActivityEntersForeground { foreground = true }
        OnActivityResult { _, result ->
            // Declining discoverability means no bond will follow.
            if (result.requestCode == pairingRequest && result.resultCode == Activity.RESULT_CANCELED) endPairing()
        }
        OnDestroy { endPairing(); shutdown() }
    }
}
