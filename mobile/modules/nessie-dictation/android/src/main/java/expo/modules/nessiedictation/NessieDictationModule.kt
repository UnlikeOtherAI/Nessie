package expo.modules.nessiedictation

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class NessieDictationModule : Module() {
    private class Capture {
        val running = AtomicBoolean(true)
        val ready = CountDownLatch(1)
        @Volatile var recorder: AudioRecord? = null
        @Volatile var audio = ByteArray(0)
        @Volatile var failed = false
        @Volatile var cancelled = false
        lateinit var worker: Thread
    }
    private val captureLock = Any()
    private var capture: Capture? = null
    override fun definition() = ModuleDefinition {
        Name("NessieDictation")
        AsyncFunction("request") { action: String, value: String, session: String ->
            val context = requireNotNull(appContext.reactContext)
            DictationCore.request(DictationCore.database(context.filesDir), action, value, session)
        }
        // Android recognition uses the process-wide engine the keyboard shares.
        AsyncFunction("engineLoad") { DictationEngine.load(requireNotNull(appContext.reactContext).filesDir) }
        AsyncFunction("engineTranscribe") { audioBase64: String ->
            val bytes = Base64.decode(audioBase64, Base64.NO_WRAP)
            check(bytes.isNotEmpty() && bytes.size % 2 == 0 && bytes.size <= 55 * 16000 * 2)
            val pcm = ShortArray(bytes.size / 2) {
                ((bytes[it * 2].toInt() and 0xff) or (bytes[it * 2 + 1].toInt() shl 8)).toShort()
            }
            DictationEngine.transcribe(requireNotNull(appContext.reactContext).filesDir, pcm)
        }
        AsyncFunction("engineRelease") { DictationEngine.release() }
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
            Base64.encodeToString(session.audio, Base64.NO_WRAP).also { session.audio = ByteArray(0) }
        }
        AsyncFunction("cancelRecording") { cancel() }
        OnActivityEntersBackground { cancel() }
        OnDestroy { cancel() }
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
    private fun record(session: Capture) {
        try {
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
            session.ready.countDown()
            val buffer = ByteArray(size)
            val output = ByteArrayOutputStream()
            while (session.running.get() && output.size() < 55 * 16000 * 2) {
                val count = recorder.read(buffer, 0, minOf(size, 55 * 16000 * 2 - output.size()))
                if (!session.running.get()) break
                check(count > 0)
                output.write(buffer, 0, count)
            }
            if (!session.cancelled) session.audio = output.toByteArray()
        } catch (_: Exception) { if (!session.cancelled) session.failed = true }
        finally {
            session.ready.countDown()
            try { session.recorder?.stop() } catch (_: Exception) { }
            session.recorder?.release(); session.recorder = null
            session.running.set(false)
            DictationMicrophone.release(session)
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
        stop(session); session.audio = ByteArray(0)
    }
}
