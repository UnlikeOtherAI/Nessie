package expo.modules.nessiephonekeyboard

/** Registration survives backgrounding only while the system pairs: from the discoverability
 * prompt until the bond settles or the bounded window ends. Returning to the app does not end it,
 * because Android shows its own pairing-confirmation screen after the prompt. */
internal class PairingTransition {
    var generation = 0
        private set
    private var pending = false
    fun begin() { check(!pending) { "pairing" }; pending = true; generation++ }
    fun pause(): Boolean = !pending
    fun finish() { pending = false; generation++ }
    fun expire(expected: Int): Boolean {
        if (expected != generation || !pending) return false
        finish()
        return true
    }
}
