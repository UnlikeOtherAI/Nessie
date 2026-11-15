package expo.modules.nessiephonekeyboard

import android.Manifest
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
        AsyncFunction("discover") { controller().discover(requireNotNull(appContext.currentActivity)) }.runOnQueue(Queues.MAIN)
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
        OnActivityEntersBackground { shutdown("disconnected") }
        OnDestroy { shutdown() }
    }
}
