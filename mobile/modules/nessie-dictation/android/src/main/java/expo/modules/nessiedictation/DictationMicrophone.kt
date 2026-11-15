package expo.modules.nessiedictation

/**
 * One microphone owner per process. The app's recorder and the keyboard run in
 * the same process when both are alive, so each claims the microphone before it
 * creates an AudioRecord and gives it back when that recorder is released.
 */
object DictationMicrophone {
    private var owner: Any? = null

    @Synchronized
    fun claim(candidate: Any): Boolean {
        if (owner != null && owner !== candidate) return false
        owner = candidate
        return true
    }

    @Synchronized
    fun release(candidate: Any) {
        if (owner === candidate) owner = null
    }

    @Synchronized
    fun busy(): Boolean = owner != null
}
