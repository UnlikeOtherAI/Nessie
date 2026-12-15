package expo.modules.nessiedictation

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import kotlin.math.sqrt

/** 0..1 from the RMS of one 16-bit PCM read, scaled so ordinary speech fills most of the bar. */
internal fun pcmLevel(buffer: ShortArray, count: Int): Float {
    if (count <= 0) return 0f
    var sum = 0.0
    for (i in 0 until count) { val sample = buffer[i] / 32768.0; sum += sample * sample }
    return (sqrt(sum / count) * 4).coerceIn(0.0, 1.0).toFloat()
}

/**
 * 16 kHz mono capture with its own worker, cut into segments by [PcmSegmenter];
 * only the open segment is held, never on disk.
 */
internal interface KeyboardCapture {
    /**
     * False when the microphone is owned elsewhere or cannot start. `segment`
     * runs on the audio worker for each closed segment, in order; `limit` runs
     * there once when the hour is reached and capture has ended.
     */
    fun start(level: (Float) -> Unit, segment: (ShortArray) -> Unit, limit: () -> Unit): Boolean
    /** Stops, releases the microphone and returns the open segment. */
    fun stop(): ShortArray
    /** Stops, releases the microphone and discards the audio. */
    fun cancel()
}

internal class KeyboardRecorder : KeyboardCapture {
    private val lock = Any()
    private var recorder: AudioRecord? = null
    private var worker: Thread? = null
    @Volatile private var running = false
    private var segments: PcmSegmenter? = null

    @SuppressLint("MissingPermission") // The keyboard checks RECORD_AUDIO before offering Dictate.
    override fun start(level: (Float) -> Unit, segment: (ShortArray) -> Unit, limit: () -> Unit): Boolean =
        synchronized(lock) {
            if (recorder != null || !DictationMicrophone.claim(this)) return false
            try {
                val size = AudioRecord.getMinBufferSize(16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
                check(size > 0)
                val created = AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size * 2)
                recorder = created
                check(created.state == AudioRecord.STATE_INITIALIZED)
                created.startRecording()
                check(created.recordingState == AudioRecord.RECORDSTATE_RECORDING)
                val cutter = PcmSegmenter(segment).also { segments = it }
                running = true
                worker = Thread({ read(created, cutter, maxOf(1, size / 2), level, limit) }, "nessie-keyboard-audio")
                    .also { it.start() }
                true
            } catch (_: Exception) {
                releaseLocked(); false
            }
        }

    private fun read(source: AudioRecord, cutter: PcmSegmenter, chunk: Int, level: (Float) -> Unit, limit: () -> Unit) {
        val buffer = ShortArray(chunk)
        while (running) {
            val read = source.read(buffer, 0, buffer.size)
            if (!running || read <= 0) break
            level(pcmLevel(buffer, read))
            if (!cutter.push(buffer, read)) { running = false; limit(); break }
        }
    }

    override fun stop(): ShortArray = synchronized(lock) {
        halt()
        val result = segments?.tail() ?: ShortArray(0)
        releaseLocked()
        result
    }

    override fun cancel() = synchronized(lock) { halt(); releaseLocked() }

    private fun halt() {
        running = false
        try { recorder?.stop() } catch (_: Exception) { }
        worker?.join(3000)
        worker = null
    }

    private fun releaseLocked() {
        running = false
        recorder?.release(); recorder = null
        segments?.clear(); segments = null
        DictationMicrophone.release(this)
    }
}
