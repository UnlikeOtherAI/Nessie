package expo.modules.nessiephonekeyboard

import android.annotation.SuppressLint
import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothHidDevice
import android.bluetooth.BluetoothHidDeviceAppSdpSettings
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper

/** Foreground-only HID peripheral. All methods and callbacks run on the main thread. */
@androidx.annotation.RequiresApi(28)
@SuppressLint("MissingPermission") // Bridge checks runtime grants before entry; revoked grants fail closed.
class PhoneKeyboard(private val context: Context) {
    private val handler = Handler(Looper.getMainLooper())
    private val adapter get() = context.getSystemService(BluetoothManager::class.java)?.adapter
    private var hid: BluetoothHidDevice? = null
    private var active = false
    private var registered = false
    private var generation = 0
    private var connection = 0
    private var selected: BluetoothDevice? = null
    private var connected: BluetoothDevice? = null
    private var capsLock: Boolean? = null
    private var phase = "idle"
    private val pump = ReportPump(
        { bytes -> connected?.let { hid?.sendReport(it, 0, bytes) } == true },
        { delay, action -> handler.postDelayed({ action() }, delay.toLong()); Unit },
        { drop() }
    )
    fun status(): Map<String, Any?> = mapOf(
        "connection" to connection, "phase" to phase, "registered" to registered, "busy" to pump.busy,
        "destination" to connected?.let { device(it) }, "capsLock" to capsLock,
        "devices" to if (registered) adapter?.bondedDevices?.map { device(it) } else emptyList<Any>()
    )
    private fun device(value: BluetoothDevice) = mapOf("id" to value.address, "name" to (value.name ?: value.address))
    fun start() {
        check(adapter?.isEnabled == true) { "bluetooth_off" }
        if (active) return
        active = true; phase = "starting"
        val token = ++generation
        val accepted = try { adapter?.getProfileProxy(context, object : BluetoothProfile.ServiceListener {
            override fun onServiceConnected(profile: Int, proxy: BluetoothProfile) {
                handler.post {
                    if (!active || token != generation) {
                        adapter?.closeProfileProxy(profile, proxy); return@post
                    }
                    hid = proxy as BluetoothHidDevice
                    val sdp = BluetoothHidDeviceAppSdpSettings("Nessie Keyboard", "Phone keyboard",
                        "UnlikeOtherAI", BluetoothHidDevice.SUBCLASS1_KEYBOARD, KeyboardReports.descriptor)
                    try {
                        if (hid?.registerApp(sdp, null, null, { handler.post(it) }, callback(token)) != true) stop("unsupported")
                    } catch (_: Exception) { stop("unavailable") }
                }
            }
            override fun onServiceDisconnected(profile: Int) { handler.post { if (token == generation) stop("disconnected") } }
        }, BluetoothProfile.HID_DEVICE) == true } catch (_: Exception) { false }
        if (!accepted) stop("unsupported")
        handler.postDelayed({ if (token == generation && !registered) stop("unsupported") }, 8000)
    }
    @Suppress("DEPRECATION")
    fun discover(activity: Activity, requestCode: Int) {
        check(registered) { "not_ready" }
        activity.startActivityForResult(Intent(BluetoothAdapter.ACTION_REQUEST_DISCOVERABLE)
            .putExtra(BluetoothAdapter.EXTRA_DISCOVERABLE_DURATION, 120), requestCode)
    }
    fun connect(id: String) {
        check(registered && connected == null && selected == null) { "not_ready" }
        val target = adapter?.bondedDevices?.firstOrNull { it.address == id } ?: error("not_paired")
        selected = target; capsLock = null; phase = "connecting"
        try {
            check(hid?.connect(target) == true) { "connection" }
        } catch (error: Exception) {
            selected = null; phase = "ready"; throw error
        }
        val token = generation
        handler.postDelayed({
            if (token == generation && selected == target && connected == null) {
                drop(); phase = "disconnected"
            }
        }, 12000)
    }
    fun send(id: String, text: String, control: Boolean, confirmed: Boolean, expectedConnection: Int, done: (String?) -> Unit) {
        check(connection == expectedConnection && registered && connected?.address == id && selected == connected) { "destination" }
        check(confirmed && capsLock != true) { "layout" }
        pump.start(if (control) KeyboardReports.control(text) else KeyboardReports.text(text), done)
    }
    fun cancel() { pump.cancel() }
    fun disconnect() { pump.cancel(); drop(); phase = if (registered) "ready" else "idle" }
    private fun drop() {
        val target = connected ?: selected
        connection++; connected = null; selected = null; capsLock = null
        if (target != null) try { hid?.disconnect(target) } catch (_: Exception) { }
    }
    fun stop(reason: String = "idle") {
        active = false; generation++
        pump.cancel(); drop()
        val proxy = hid; hid = null; registered = false; phase = reason
        try { proxy?.unregisterApp() } catch (_: Exception) { }
        if (proxy != null) try { adapter?.closeProfileProxy(BluetoothProfile.HID_DEVICE, proxy) } catch (_: Exception) { }
    }
    private fun callback(token: Int) = object : BluetoothHidDevice.Callback() {
        private fun valid() = active && token == generation
        override fun onAppStatusChanged(pluggedDevice: BluetoothDevice?, isRegistered: Boolean) {
            if (!valid()) return
            if (!isRegistered) { stop("disconnected"); return }
            registered = true; phase = "ready"
            // OS pairing authorizes the bond, but never selects an output destination.
            if (pluggedDevice != null && pluggedDevice != selected) hid?.disconnect(pluggedDevice)
        }
        override fun onConnectionStateChanged(device: BluetoothDevice, state: Int) {
            if (!valid()) return
            if (device != selected) {
                if (state == BluetoothProfile.STATE_CONNECTED) hid?.disconnect(device)
                return
            }
            when (state) {
                BluetoothProfile.STATE_CONNECTED -> {
                    connection++; connected = device; capsLock = null; phase = "connected"; pump.cancel()
                }
                BluetoothProfile.STATE_DISCONNECTED -> {
                    pump.cancel("disconnected"); drop(); phase = "disconnected"
                }
            }
        }
        override fun onGetReport(device: BluetoothDevice, type: Byte, id: Byte, bufferSize: Int) {
            if (!valid()) return
            val data = when {
                id.toInt() != 0 -> null
                type == BluetoothHidDevice.REPORT_TYPE_INPUT -> pump.current
                type == BluetoothHidDevice.REPORT_TYPE_OUTPUT -> byteArrayOf(if (capsLock == true) 2 else 0)
                else -> null
            }
            if (data == null) hid?.reportError(device, BluetoothHidDevice.ERROR_RSP_INVALID_RPT_ID)
            else if (bufferSize != 0 && bufferSize < data.size) hid?.reportError(device, BluetoothHidDevice.ERROR_RSP_INVALID_PARAM)
            else hid?.replyReport(device, type, id, data)
        }
        override fun onSetReport(device: BluetoothDevice, type: Byte, id: Byte, data: ByteArray) {
            if (!valid()) return
            if (type != BluetoothHidDevice.REPORT_TYPE_OUTPUT || id.toInt() != 0 || data.size != 1) {
                hid?.reportError(device, BluetoothHidDevice.ERROR_RSP_INVALID_PARAM); return
            }
            leds(device, data)
            hid?.reportError(device, BluetoothHidDevice.ERROR_RSP_SUCCESS)
        }
        override fun onInterruptData(device: BluetoothDevice, reportId: Byte, data: ByteArray) {
            if (valid() && reportId.toInt() == 0 && data.size == 1) leds(device, data)
        }
        private fun leds(device: BluetoothDevice, data: ByteArray) {
            if (device != connected) return
            capsLock = data[0].toInt() and 2 != 0
            if (capsLock == true && pump.busy) pump.cancel("layout")
        }
        override fun onSetProtocol(device: BluetoothDevice, protocol: Byte) {
            // Unnumbered eight-byte reports have the same format in boot and report modes.
            if (valid() && device == connected) pump.cancel()
        }
        override fun onVirtualCableUnplug(device: BluetoothDevice) {
            if (valid() && device == selected) disconnect()
        }
    }
}
