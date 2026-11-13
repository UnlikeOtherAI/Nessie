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
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

class NessieDictationModule : Module() {
    private val recording = AtomicBoolean(false)
    private var worker: Thread? = null
    private var audio = ByteArray(0)
    private var failure = false
    override fun definition() = ModuleDefinition {
        Name("NessieDictation")
        AsyncFunction("request") { action: String, value: String, session: String ->
            val context = requireNotNull(appContext.reactContext)
            DictationCore.request(File(context.filesDir, "dictation.sqlite3").absolutePath, action, value, session)
        }
        AsyncFunction("copy") { text: String ->
            val context = requireNotNull(appContext.reactContext)
            (context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager)
                .setPrimaryClip(ClipData.newPlainText("", text))
        }
        AsyncFunction("startRecording") {
            val context = requireNotNull(appContext.reactContext)
            // The RN foreground screen requests runtime permission before this call.
            check(context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED)
            check(recording.compareAndSet(false, true))
            audio = ByteArray(0)
            failure = false
            val ready = java.util.concurrent.CountDownLatch(1)
            worker = Thread {
                var recorder: AudioRecord? = null
                try {
                    val size = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
                    check(size > 0)
                    recorder = AudioRecord(MediaRecorder.AudioSource.MIC, 16000,
                        AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size * 2)
                    check(recorder.state == AudioRecord.STATE_INITIALIZED)
                    recorder.startRecording()
                    check(recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING)
                    ready.countDown()
                    val buffer = ByteArray(size)
                    val output = ByteArrayOutputStream()
                    while (recording.get() && output.size() < 55 * 16000 * 2) {
                        val count = recorder.read(buffer, 0, minOf(size, 55 * 16000 * 2 - output.size()))
                        check(count > 0)
                        output.write(buffer, 0, count)
                    }
                    audio = output.toByteArray()
                } catch (_: Exception) { failure = true }
                finally {
                    ready.countDown()
                    try { recorder?.stop() } catch (_: Exception) { }
                    recorder?.release()
                    recording.set(false)
                }
            }.also { it.start() }
            check(ready.await(5, java.util.concurrent.TimeUnit.SECONDS) && !failure)
        }
        AsyncFunction("stopRecording") {
            recording.set(false)
            worker?.join(3000)
            check(worker?.isAlive != true && !failure)
            Base64.encodeToString(audio, Base64.NO_WRAP).also { audio = ByteArray(0) }
        }
        AsyncFunction("cancelRecording") {
            recording.set(false); worker?.join(3000); audio = ByteArray(0)
        }
        OnDestroy { recording.set(false) }
    }
}
