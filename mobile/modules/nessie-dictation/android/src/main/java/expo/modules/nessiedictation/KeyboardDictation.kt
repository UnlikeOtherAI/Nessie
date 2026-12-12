package expo.modules.nessiedictation

import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/**
 * Tap to start, tap to stop; a dictation runs until it is stopped, up to an
 * hour. Each closed segment is recognized on `background` (one serial worker)
 * while the person keeps talking. Stop admits one core session for the whole
 * dictation and completes it with every segment's text plus the tail, so the
 * field and history get one dictionary-corrected transcript. Every UI callback
 * is delivered through `main`. A generation fences each dictation: cancelling
 * (Cancel, keyboard hidden, input finished) cancels the core session, so a late
 * recognition can neither insert text nor reach history.
 */
internal class KeyboardDictation(
    private val capture: KeyboardCapture,
    private val sessions: DictationSessions,
    private val preload: () -> Unit,
    private val transcribe: (ShortArray) -> String,
    private val background: (Runnable) -> Unit,
    private val main: (Runnable) -> Unit,
    private val listener: Listener,
    /** Segments queued or recognizing; one more means recognition has fallen behind. */
    private val maxPending: Int = 2,
) {
    enum class Phase { IDLE, RECORDING, TRANSCRIBING }
    enum class Failure { MICROPHONE, UNAVAILABLE, TRANSCRIPTION }

    interface Listener {
        fun phase(phase: Phase)
        fun level(level: Float)
        fun commit(text: String)
        fun failed(failure: Failure)
    }

    /** One dictation's recognized segments. Texts are written only on `background`. */
    private class Run(val owner: Int) {
        val texts = mutableListOf<String>()
        val samples = AtomicLong()
        val pending = AtomicInteger()
        @Volatile var failed = false
    }

    private val lock = Any()
    private var generation = 0
    private var session: String? = null
    private var run: Run? = null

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
        val dictation = synchronized(lock) { Run(++generation) }
        val owner = dictation.owner
        run = dictation
        val started = capture.start(
            level = { value -> main(Runnable { if (current(owner)) listener.level(value) }) },
            segment = { pcm -> segment(dictation, pcm) },
            limit = { main(Runnable { if (current(owner) && phase == Phase.RECORDING) stop() }) },
        )
        if (!started) { run = null; listener.failed(Failure.MICROPHONE); return false }
        enter(Phase.RECORDING)
        // Warm the shared engine while the person speaks; failures surface on stop.
        background(Runnable { try { preload() } catch (_: Exception) { } })
        return true
    }

    /** Audio worker: queues one closed segment behind the earlier ones. */
    private fun segment(dictation: Run, pcm: ShortArray) {
        dictation.samples.addAndGet(pcm.size.toLong())
        if (dictation.failed || !current(dictation.owner)) return
        if (dictation.pending.incrementAndGet() > maxPending) { fail(dictation); return }
        background(Runnable {
            try {
                if (!dictation.failed && current(dictation.owner)) dictation.texts += transcribe(pcm)
            } catch (_: Exception) { fail(dictation) } finally { dictation.pending.decrementAndGet() }
        })
    }

    /** Recognition failed or fell behind: the whole dictation stops; audio is never dropped silently. */
    private fun fail(dictation: Run) {
        dictation.failed = true
        main(Runnable {
            if (!current(dictation.owner) || phase == Phase.IDLE) return@Runnable
            cancel()
            listener.failed(Failure.TRANSCRIPTION)
        })
    }

    fun stop() {
        if (phase != Phase.RECORDING) return
        val dictation = run ?: return
        val tail = capture.stop()
        if (dictation.failed) return
        if (tail.isEmpty() && dictation.samples.get() == 0L) { run = null; enter(Phase.IDLE); return }
        enter(Phase.TRANSCRIBING)
        // Queued behind every segment, so all their texts are in when it runs.
        background(Runnable { recognize(dictation, tail) })
    }

    private fun recognize(dictation: Run, tail: ShortArray) {
        val owner = dictation.owner
        try {
            if (dictation.failed) return
            var refused = false
            val total = dictation.samples.get() + tail.size
            val token = synchronized(lock) {
                if (owner != generation) return
                sessions.begin(total.toInt()).also { session = it; refused = it == null }
            }
            if (refused || token == null) { finish(owner) { listener.failed(Failure.UNAVAILABLE) }; return }
            val parts = dictation.texts + if (tail.isEmpty()) "" else transcribe(tail)
            val text = parts.map { it.trim() }.filter { it.isNotEmpty() }.joinToString(" ")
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
        run = null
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
        run = null
        if (phase == Phase.RECORDING) capture.cancel()
        if (phase != Phase.IDLE) enter(Phase.IDLE)
    }
}

/** How long a dictation has been recording, as m:ss, or h:mm:ss from an hour. */
internal fun elapsed(millis: Long): String {
    val seconds = maxOf(0L, millis / 1000)
    val hours = seconds / 3600
    val minutes = seconds / 60 % 60
    val rest = seconds % 60
    return if (hours > 0) String.format(Locale.ROOT, "%d:%02d:%02d", hours, minutes, rest)
    else String.format(Locale.ROOT, "%d:%02d", minutes, rest)
}
