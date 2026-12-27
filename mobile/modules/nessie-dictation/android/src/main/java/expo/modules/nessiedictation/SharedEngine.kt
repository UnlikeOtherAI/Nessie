package expo.modules.nessiedictation

import java.io.File

internal interface Recognizer {
    fun transcribe(samples: FloatArray): String
    fun release()
}

/**
 * One recognition engine per process, shared by the app and the keyboard.
 * Loading, decoding and releasing are serialized on one lock, so the model is
 * never constructed twice and a decode never runs on a released engine.
 * `ready` tells the core about admission only after a verified load succeeds.
 */
internal class SharedEngine(
    private val prepare: (filesDir: File) -> Recognizer,
    private val ready: (filesDir: File, ready: Boolean) -> Unit,
) {
    private val lock = Any()
    private var recognizer: Recognizer? = null
    private var owner: File? = null
    @Volatile private var loadedFlag = false

    /** Non-blocking hint for UI; the authoritative state is behind the lock. */
    val loaded: Boolean get() = loadedFlag

    fun load(filesDir: File) {
        synchronized(lock) { loadLocked(filesDir) }
    }

    fun transcribe(filesDir: File, pcm: ShortArray, count: Int = pcm.size): String = synchronized(lock) {
        val engine = loadLocked(filesDir)
        engine.transcribe(FloatArray(count) { pcm[it] / 32768f })
    }

    fun release() {
        synchronized(lock) {
            val engine = recognizer ?: return
            val directory = owner
            recognizer = null; owner = null; loadedFlag = false
            try { engine.release() } finally { if (directory != null) ready(directory, false) }
        }
    }

    /** Drops the loaded recognizer to reclaim memory without revoking model readiness. */
    fun evict() {
        synchronized(lock) {
            val engine = recognizer ?: return
            recognizer = null; owner = null; loadedFlag = false
            engine.release()
        }
    }

    private fun loadLocked(filesDir: File): Recognizer {
        recognizer?.let { return it }
        val engine = prepare(filesDir)
        try { ready(filesDir, true) } catch (error: Exception) { engine.release(); throw error }
        recognizer = engine; owner = filesDir; loadedFlag = true
        return engine
    }
}
