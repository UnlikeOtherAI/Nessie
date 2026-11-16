package expo.modules.nessiephonekeyboard

/** Single-threaded scheduler. Every key-down is followed by key-up, including cancellation. */
class ReportPump(
    private val send: (ByteArray) -> Boolean,
    private val later: (Int, () -> Unit) -> Unit,
    private val lost: () -> Unit
) {
    private var generation = 0
    private var finish: ((String?) -> Unit)? = null
    var current = KeyboardReports.released(); private set
    val busy get() = finish != null
    private fun write(report: ByteArray): Boolean {
        val accepted = try { send(report) } catch (_: Exception) { false }
        if (accepted) current = report.copyOf()
        return accepted
    }
    fun start(reports: List<ByteArray>, done: (String?) -> Unit) {
        check(!busy) { "busy" }
        val token = ++generation
        finish = done
        if (!write(KeyboardReports.released())) { cancel("transport"); return }
        fun step(index: Int, down: Boolean) {
            if (token != generation) return
            if (index == reports.size) {
                val callback = finish; finish = null; callback?.invoke(null); return
            }
            if (!write(if (down) reports[index] else KeyboardReports.released())) {
                cancel("transport"); return
            }
            later(20) { step(if (down) index else index + 1, !down) }
        }
        later(20) { step(0, true) }
    }
    fun cancel(reason: String = "cancelled") {
        generation++
        val callback = finish; finish = null
        // If release is rejected, sever the HID connection; never keep a possibly held key alive.
        if (!write(KeyboardReports.released())) lost()
        callback?.invoke(reason)
    }
}
