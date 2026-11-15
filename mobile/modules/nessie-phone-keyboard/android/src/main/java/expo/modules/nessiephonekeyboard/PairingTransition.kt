package expo.modules.nessiephonekeyboard

/** Only the discoverability activity may retain registration during a bounded pause. */
internal class PairingTransition {
    var generation = 0
        private set
    private var pending = false
    fun begin() { check(!pending) { "pairing" }; pending = true; generation++ }
    fun pause(): Boolean = !pending
    fun resume() { pending = false; generation++ }
    fun expire(expected: Int): Boolean {
        if (expected != generation || !pending) return false
        resume()
        return true
    }
}
