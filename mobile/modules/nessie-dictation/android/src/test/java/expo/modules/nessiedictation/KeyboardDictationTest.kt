package expo.modules.nessiedictation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KeyboardDictationTest {
    private class FakeCapture(var audio: ShortArray = ShortArray(1600) { 100 }) : KeyboardCapture {
        var started = 0; var stopped = 0; var cancelled = 0; var available = true
        var level: ((Float) -> Unit)? = null; var limit: (() -> Unit)? = null
        var segment: ((ShortArray) -> Unit)? = null
        override fun start(level: (Float) -> Unit, segment: (ShortArray) -> Unit, limit: () -> Unit): Boolean {
            if (!available) return false
            started += 1; this.level = level; this.segment = segment; this.limit = limit; return true
        }
        override fun stop(): ShortArray { stopped += 1; return audio }
        override fun cancel() { cancelled += 1 }
    }

    /** Mirrors the core's single active token: late completion after cancel is refused. */
    private class FakeSessions(var admit: Boolean = true) : DictationSessions {
        var active: String? = null; var next = 0
        val history = mutableListOf<String>(); val cancelled = mutableListOf<String>(); val admitted = mutableListOf<Int>()
        override fun begin(samples: Int): String? {
            if (!admit || active != null) return null
            admitted += samples
            return (++next).toString().also { active = it }
        }
        override fun complete(session: String, transcript: String): String {
            check(active == session) { "cancelled" }
            active = null
            val corrected = transcript.replace("nessy", "Nessie")
            if (corrected.isNotEmpty()) history += corrected
            return corrected
        }
        override fun cancel(session: String) { if (active == session) active = null; cancelled += session }
    }

    private class Events : KeyboardDictation.Listener {
        val phases = mutableListOf<KeyboardDictation.Phase>(); val commits = mutableListOf<String>()
        val failures = mutableListOf<KeyboardDictation.Failure>(); val levels = mutableListOf<Float>()
        override fun phase(phase: KeyboardDictation.Phase) { phases += phase }
        override fun level(level: Float) { levels += level }
        override fun commit(text: String) { commits += text }
        override fun failed(failure: KeyboardDictation.Failure) { failures += failure }
    }

    private class Queue {
        val tasks = ArrayDeque<Runnable>()
        fun post(task: Runnable) { tasks += task }
        fun drain() { while (tasks.isNotEmpty()) tasks.removeFirst().run() }
    }

    private fun dictation(
        capture: KeyboardCapture, sessions: DictationSessions, events: Events,
        background: Queue? = null, recognize: (ShortArray) -> String = { "hello nessy" },
    ): KeyboardDictation = KeyboardDictation(
        capture, sessions, preload = { }, transcribe = recognize,
        background = { if (background == null) it.run() else background.post(it) },
        main = { it.run() }, listener = events,
    )

    @Test fun tapToStartAndStopCommitsTheCorrectedTranscriptAndSavesHistory() {
        val capture = FakeCapture(); val sessions = FakeSessions(); val events = Events()
        val subject = dictation(capture, sessions, events)
        subject.toggle()
        assertEquals(KeyboardDictation.Phase.RECORDING, subject.phase)
        capture.level?.invoke(0.5f)
        subject.toggle()
        assertEquals(listOf("hello Nessie"), events.commits)
        assertEquals(listOf("hello Nessie"), sessions.history)
        assertEquals(listOf(0.5f), events.levels)
        assertEquals(KeyboardDictation.Phase.IDLE, subject.phase)
        assertEquals(1, capture.stopped)
    }

    @Test fun cancelDuringRecognitionCancelsTheSessionAndNeverReachesHistory() {
        val capture = FakeCapture(); val sessions = FakeSessions(); val events = Events(); val worker = Queue()
        lateinit var subject: KeyboardDictation
        subject = dictation(capture, sessions, events, worker) { subject.cancel(); "late text" }
        subject.start(); worker.drain()
        subject.stop()
        worker.drain()
        assertTrue(events.commits.isEmpty())
        assertTrue(sessions.history.isEmpty())
        assertEquals(listOf("1"), sessions.cancelled)
        assertEquals(KeyboardDictation.Phase.IDLE, subject.phase)
    }

    @Test fun hidingTheKeyboardWhileRecordingReleasesTheMicrophoneAndStartsNothing() {
        val capture = FakeCapture(); val sessions = FakeSessions(); val events = Events()
        val subject = dictation(capture, sessions, events)
        subject.start()
        subject.cancel()
        assertEquals(1, capture.cancelled)
        assertEquals(0, sessions.next)
        capture.limit?.invoke()
        assertEquals(0, capture.stopped)
    }

    @Test fun refusedAdmissionReportsUnavailable() {
        val events = Events()
        val subject = dictation(FakeCapture(), FakeSessions(admit = false), events)
        subject.start(); subject.stop()
        assertEquals(listOf(KeyboardDictation.Failure.UNAVAILABLE), events.failures)
        assertTrue(events.commits.isEmpty())
    }

    @Test fun recognitionFailureCancelsItsSession() {
        val sessions = FakeSessions(); val events = Events()
        val subject = dictation(FakeCapture(), sessions, events) { error("decoder") }
        subject.start(); subject.stop()
        assertEquals(listOf(KeyboardDictation.Failure.TRANSCRIPTION), events.failures)
        assertEquals(listOf("1"), sessions.cancelled)
        assertEquals(null, sessions.active)
        assertTrue(sessions.history.isEmpty())
    }

    @Test fun busyMicrophoneReportsAndStaysIdle() {
        val events = Events()
        val subject = dictation(FakeCapture().apply { available = false }, FakeSessions(), events)
        assertFalse(subject.start())
        assertEquals(KeyboardDictation.Phase.IDLE, subject.phase)
        assertEquals(listOf(KeyboardDictation.Failure.MICROPHONE), events.failures)
    }

    @Test fun silenceOrAnEmptyRecordingInsertsNothing() {
        val sessions = FakeSessions(); val events = Events()
        dictation(FakeCapture(ShortArray(0)), sessions, events).apply { start(); stop() }
        dictation(FakeCapture(), sessions, events) { "" }.apply { start(); stop() }
        assertTrue(events.commits.isEmpty())
        assertTrue(sessions.history.isEmpty())
    }

    @Test fun theHourLimitStopsAndTranscribes() {
        val capture = FakeCapture(); val events = Events()
        val subject = dictation(capture, FakeSessions(), events)
        subject.start()
        capture.limit?.invoke()
        assertEquals(1, capture.stopped)
        assertEquals(listOf("hello Nessie"), events.commits)
    }

    @Test fun segmentsAreRecognizedWhileRecordingAndStopSavesOneJoinedTranscript() {
        val capture = FakeCapture(ShortArray(800) { 1 }); val sessions = FakeSessions(); val events = Events()
        val worker = Queue(); val heard = mutableListOf<Int>()
        val subject = dictation(capture, sessions, events, worker) { heard += it.size; "part ${heard.size} nessy" }
        subject.start(); worker.drain()
        capture.segment?.invoke(ShortArray(480_000))
        capture.segment?.invoke(ShortArray(240_000))
        worker.drain()
        // Recognized in the background, before Stop and without a core session.
        assertEquals(listOf(480_000, 240_000), heard)
        assertEquals(0, sessions.next)
        assertEquals(KeyboardDictation.Phase.RECORDING, subject.phase)
        subject.stop(); worker.drain()
        assertEquals(listOf(480_000 + 240_000 + 800), sessions.admitted)
        assertEquals(listOf("part 1 Nessie part 2 Nessie part 3 Nessie"), events.commits)
        assertEquals(events.commits, sessions.history)
        assertEquals(KeyboardDictation.Phase.IDLE, subject.phase)
    }

    @Test fun anEmptyTailStillCompletesTheRecognizedSegments() {
        val capture = FakeCapture(ShortArray(0)); val sessions = FakeSessions(); val events = Events()
        var calls = 0
        val subject = dictation(capture, sessions, events) { calls += 1; "only nessy" }
        subject.start()
        capture.segment?.invoke(ShortArray(240_000))
        subject.stop()
        assertEquals(1, calls)
        assertEquals(listOf(240_000), sessions.admitted)
        assertEquals(listOf("only Nessie"), events.commits)
    }

    @Test fun recognitionFallingBehindFailsTheDictationInsteadOfDroppingAudio() {
        val capture = FakeCapture(); val sessions = FakeSessions(); val events = Events(); val worker = Queue()
        val subject = dictation(capture, sessions, events, worker)
        subject.start()
        repeat(3) { capture.segment?.invoke(ShortArray(240_000)) }
        assertEquals(listOf(KeyboardDictation.Failure.TRANSCRIPTION), events.failures)
        assertEquals(1, capture.cancelled)
        assertEquals(KeyboardDictation.Phase.IDLE, subject.phase)
        worker.drain()
        assertTrue(events.commits.isEmpty())
        assertEquals(0, sessions.next)
    }

    @Test fun aFailedSegmentStopsTheDictationAndAdmitsNothing() {
        val capture = FakeCapture(); val sessions = FakeSessions(); val events = Events()
        val subject = dictation(capture, sessions, events) { error("decoder") }
        subject.start()
        capture.segment?.invoke(ShortArray(240_000))
        assertEquals(listOf(KeyboardDictation.Failure.TRANSCRIPTION), events.failures)
        assertEquals(KeyboardDictation.Phase.IDLE, subject.phase)
        assertEquals(0, sessions.next)
    }

    @Test fun cancelDiscardsRecognizedSegments() {
        val capture = FakeCapture(); val sessions = FakeSessions(); val events = Events(); val worker = Queue()
        val subject = dictation(capture, sessions, events, worker)
        subject.start()
        capture.segment?.invoke(ShortArray(240_000))
        subject.cancel(); worker.drain()
        subject.start(); subject.stop(); worker.drain()
        assertEquals(listOf(1600), sessions.admitted)
        assertEquals(listOf("hello Nessie"), events.commits)
    }

    @Test fun elapsedTimeReadsAsMinutesAndSeconds() {
        assertEquals("0:00", elapsed(999))
        assertEquals("1:05", elapsed(65_000))
        assertEquals("59:59", elapsed(3_599_000))
        assertEquals("1:00:00", elapsed(3_600_000))
    }
}
