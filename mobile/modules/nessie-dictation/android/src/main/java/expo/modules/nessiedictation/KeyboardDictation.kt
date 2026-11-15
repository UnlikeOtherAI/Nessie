package expo.modules.nessiedictation

/**
 * Tap to start, tap to stop. Recognition runs on `background`; every UI
 * callback is delivered through `main`. A generation fences each dictation:
 * cancelling (Cancel, keyboard hidden, input finished) cancels the core
 * session, so a late recognition can neither insert text nor reach history.
 */
internal class KeyboardDictation(
    private val capture: KeyboardCapture,
    private val sessions: DictationSessions,
    private val preload: () -> Unit,
    private val transcribe: (ShortArray) -> String,
    private val background: (Runnable) -> Unit,
    private val main: (Runnable) -> Unit,
    private val listener: Listener,
) {
    enum class Phase { IDLE, RECORDING, TRANSCRIBING }
    enum class Failure { MICROPHONE, UNAVAILABLE, TRANSCRIPTION }

    interface Listener {
        fun phase(phase: Phase)
        fun level(level: Float)
        fun commit(text: String)
        fun failed(failure: Failure)
    }

    private val lock = Any()
    private var generation = 0
    private var session: String? = null

    /** Main thread only. */
    var phase = Phase.IDLE
        private set

    private fun current(owner: Int) = synchronized(lock) { owner == generation }

    private fun enter(next: Phase) { phase = next; listener.phase(next) }

    fun toggle() = when (phase) {
        Phase.IDLE -> { start(); Unit }
        Phase.RECORDING -> stop()
        Phase.TRANSCRIBING -> Unit
    }

    fun start(): Boolean {
        if (phase != Phase.IDLE) return false
        val owner = synchronized(lock) { ++generation }
        val started = capture.start(
            level = { value -> main(Runnable { if (current(owner)) listener.level(value) }) },
            limit = { main(Runnable { if (current(owner) && phase == Phase.RECORDING) stop() }) },
        )
        if (!started) { listener.failed(Failure.MICROPHONE); return false }
        enter(Phase.RECORDING)
        // Warm the shared engine while the person speaks; failures surface on stop.
        background(Runnable { try { preload() } catch (_: Exception) { } })
        return true
    }

    fun stop() {
        if (phase != Phase.RECORDING) return
        val owner = synchronized(lock) { generation }
        val pcm = capture.stop()
        if (pcm.isEmpty()) { enter(Phase.IDLE); return }
        enter(Phase.TRANSCRIBING)
        background(Runnable { recognize(owner, pcm) })
    }

    private fun recognize(owner: Int, pcm: ShortArray) {
        try {
            var refused = false
            val token = synchronized(lock) {
                if (owner != generation) return
                sessions.begin(pcm.size).also { session = it; refused = it == null }
            }
            if (refused || token == null) { finish(owner) { listener.failed(Failure.UNAVAILABLE) }; return }
            val text = transcribe(pcm)
            val corrected = synchronized(lock) {
                if (owner != generation) return
                session = null
                sessions.complete(token, text)
            }
            finish(owner) { if (corrected.isNotBlank()) listener.commit(corrected) }
        } catch (_: Exception) {
            synchronized(lock) {
                if (owner == generation) { session?.let { sessions.cancel(it) }; session = null }
            }
            finish(owner) { listener.failed(Failure.TRANSCRIPTION) }
        }
    }

    private fun finish(owner: Int, then: () -> Unit) = main(Runnable {
        if (!current(owner)) return@Runnable
        enter(Phase.IDLE)
        then()
    })

    /** Discards the recording or the pending recognition and releases the microphone. */
    fun cancel() {
        synchronized(lock) {
            generation += 1
            session?.let { sessions.cancel(it) }
            session = null
        }
        if (phase == Phase.RECORDING) capture.cancel()
        if (phase != Phase.IDLE) enter(Phase.IDLE)
    }
}
