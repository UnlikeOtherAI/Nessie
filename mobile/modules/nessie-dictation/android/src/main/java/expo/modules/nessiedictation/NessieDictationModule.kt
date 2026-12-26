package expo.modules.nessiedictation

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRouting
import android.media.MediaRecorder
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.launch
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class NessieDictationModule : Module() {
    private class Capture {
        val running = AtomicBoolean(true)
        val ready = CountDownLatch(1)
        @Volatile var recorder: AudioRecord? = null
        /** The open segment when the worker ended; closed segments were already emitted. */
        @Volatile var tail = ShortArray(0)
        @Volatile var failed = false
        /** Segments emitted so far; `stopRecording` reports it so JavaScript can wait for the last one. */
        @Volatile var emitted = 0
        @Volatile var cancelled = false
        lateinit var worker: Thread
    }
    private val captureLock = Any()
    private var capture: Capture? = null
    override fun definition() = ModuleDefinition {
        Name("NessieDictation")
        // `recordingSegment` { audioBase64, index }: one closed segment, in order, emitted before
        // stopRecording resolves. `recordingLimit`: the hour is reached and capture has ended;
        // stopRecording still returns the tail.
        Events("recordingSegment", "recordingLimit", "recordingInterrupted")
        AsyncFunction("request") { action: String, value: String, session: String ->
            val context = requireNotNull(appContext.reactContext)
            DictationCore.request(DictationCore.database(context.filesDir), action, value, session)
        }
        // Android recognition uses the process-wide engine the keyboard shares.
        AsyncFunction("engineVerify") { DictationEngine.verify(requireNotNull(appContext.reactContext).filesDir) }
        AsyncFunction("engineLoad") { DictationEngine.load(requireNotNull(appContext.reactContext).filesDir) }
        AsyncFunction("engineTranscribe") { audioBase64: String ->
            val bytes = Base64.decode(audioBase64, Base64.NO_WRAP)
            // One engine call; a longer dictation arrives as segments.
            check(bytes.isNotEmpty() && bytes.size % 2 == 0 && bytes.size <= ENGINE_SECONDS * 16000 * 2)
            val pcm = ShortArray(bytes.size / 2) {
                ((bytes[it * 2].toInt() and 0xff) or (bytes[it * 2 + 1].toInt() shl 8)).toShort()
            }
            DictationEngine.transcribe(requireNotNull(appContext.reactContext).filesDir, pcm)
        }
        AsyncFunction("engineRelease") { DictationEngine.release() }
        AsyncFunction("engineEvict") { DictationEngine.evict() }
        AsyncFunction("copy") { text: String ->
            val context = requireNotNull(appContext.reactContext)
            (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                .setPrimaryClip(ClipData.newPlainText("", text))
        }
        AsyncFunction("startRecording") { start() }
        AsyncFunction("stopRecording") {
            val session = synchronized(captureLock) { requireNotNull(capture) }
            stop(session)
            check(!session.cancelled && !session.failed)
            mapOf("tail" to pcmBase64(session.tail), "segments" to session.emitted)
                .also { session.tail = ShortArray(0) }
        }
        AsyncFunction("cancelRecording") { cancel() }
        OnActivityEntersBackground {
            cancel()
            if (DictationEngine.loaded) appContext.backgroundCoroutineScope.launch { DictationEngine.evict() }
        }
        OnDestroy {
            cancel()
            if (DictationEngine.loaded) appContext.backgroundCoroutineScope.launch { DictationEngine.evict() }
        }
    }
    private fun start() {
        val context = requireNotNull(appContext.reactContext)
        check(context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
        val session = synchronized(captureLock) {
            check(capture == null && appContext.currentActivity?.hasWindowFocus() == true)
            Capture().also {
                // The keyboard may already be recording in this process.
                check(DictationMicrophone.claim(it)) { "microphone_busy" }
                capture = it
                it.worker = Thread { record(it) }
                it.worker.start()
            }
        }
        if (!session.ready.await(5, TimeUnit.SECONDS) || session.failed || session.cancelled) {
            session.cancelled = true; stop(session)
            error("microphone")
        }
    }
    // A route callback may race Stop or belong to an earlier capture.
    private fun interrupt(session: Capture) {
        synchronized(captureLock) {
            if (capture !== session || session.cancelled || !session.running.compareAndSet(true, false)) return
            session.failed = true
            session.cancelled = true
            if (session.ready.count == 0L) sendEvent("recordingInterrupted", emptyMap<String, Any>())
        }
        try { session.recorder?.stop() } catch (_: Exception) { }
    }

    private fun record(session: Capture) {
        var input: Int? = null
        val routing = AudioRouting.OnRoutingChangedListener { device ->
            val next = device.routedDevice?.id
            if (input != null && input != next) interrupt(session) else input = next
        }
        try {
            val audio = requireNotNull(appContext.reactContext).getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val size = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            check(size > 0)
            val recorder = AudioRecord(MediaRecorder.AudioSource.MIC, 16000,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size * 2)
            session.recorder = recorder
            check(recorder.state == AudioRecord.STATE_INITIALIZED)
            synchronized(captureLock) {
                check(capture === session && !session.cancelled && appContext.currentActivity?.hasWindowFocus() == true)
                recorder.startRecording()
                check(recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING)
            }
            input = recorder.routedDevice?.id
            recorder.addOnRoutingChangedListener(routing, Handler(Looper.getMainLooper()))
            session.ready.countDown()
            val segments = PcmSegmenter { segment ->
                // Emitted on this worker, so every segment precedes stopRecording's result.
                if (!session.cancelled) {
                    sendEvent("recordingSegment", mapOf("audioBase64" to pcmBase64(segment), "index" to session.emitted))
                    session.emitted += 1
                }
            }
            val buffer = ShortArray(maxOf(1, size / 2))
            var nextCheck = 0L
            while (session.running.get()) {
                val count = recorder.read(buffer, 0, buffer.size)
                if (!session.running.get()) break
                check(count > 0)
                // A competing recorder or the system privacy switch can give
                // us silent buffers instead of failing read(). Silence in the
                // room itself is valid and never stops dictation.
                val now = SystemClock.elapsedRealtime()
                if (now >= nextCheck) {
                    nextCheck = now + 500L
                    if (audio.isMicrophoneMute || (Build.VERSION.SDK_INT >= 29 &&
                            recorder.activeRecordingConfiguration?.isClientSilenced == true)) {
                        interrupt(session)
                        break
                    }
                }
                if (!segments.push(buffer, count)) {
                    if (!session.cancelled) sendEvent("recordingLimit", emptyMap<String, Any>())
                    break
                }
            }
            if (!session.cancelled) session.tail = segments.tail() else segments.clear()
        } catch (_: Exception) {
            interrupt(session)
        } finally {
            session.ready.countDown()
            try { session.recorder?.removeOnRoutingChangedListener(routing) } catch (_: Exception) { }
            try { session.recorder?.stop() } catch (_: Exception) { }
            session.recorder?.release(); session.recorder = null
            session.running.set(false)
            DictationMicrophone.release(session)
            synchronized(captureLock) {
                if (capture === session && session.failed) capture = null
            }
        }
    }
    private fun stop(session: Capture) {
        session.running.set(false)
        try { session.recorder?.stop() } catch (_: Exception) { }
        session.worker.join(3000)
        check(!session.worker.isAlive)
        DictationMicrophone.release(session)
        synchronized(captureLock) { if (capture === session) capture = null }
    }
    private fun cancel() {
        val session = synchronized(captureLock) {
            capture?.also { it.cancelled = true; it.running.set(false) }
        } ?: return
        stop(session); session.tail = ShortArray(0)
    }
    private companion object { const val ENGINE_SECONDS = 55 }
}
