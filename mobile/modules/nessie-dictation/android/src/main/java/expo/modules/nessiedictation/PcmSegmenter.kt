package expo.modules.nessiedictation

import android.util.Base64
import kotlin.math.abs

/**
 * One continuous dictation, cut for the engine by the rule Notes uses
 * (`Segment` in native/dictation/src/note_capture.rs): a segment closes at
 * 30 s, or at 15 s or more once 0.5 s of near-silence (|s| < 0.01 full scale)
 * has passed. Only the open segment is held, in memory; a dictation ends at an
 * hour. Not thread-safe: one audio worker feeds it.
 */
internal class PcmSegmenter(private val closed: (ShortArray) -> Unit) {
    companion object {
        const val RATE = 16000
        const val SEGMENT_SAMPLES = 30 * RATE
        const val QUIET_AFTER_SAMPLES = 15 * RATE
        const val QUIET_SAMPLES = RATE / 2
        /** 0.01 of full scale: |s| / 32768 < 0.01. */
        const val QUIET_LEVEL = 328
        const val MAX_SAMPLES = 3600L * RATE
    }

    private val buffer = ShortArray(SEGMENT_SAMPLES)
    private var count = 0
    private var quiet = 0

    /** Every sample taken so far, closed segments and the open one. */
    var total = 0L
        private set

    val full: Boolean get() = total >= MAX_SAMPLES

    /** Takes `length` samples, closing segments on the way; false once the hour is reached. */
    fun push(samples: ShortArray, length: Int): Boolean {
        for (i in 0 until length) {
            if (full) return false
            val sample = samples[i]
            buffer[count++] = sample
            total += 1
            quiet = if (abs(sample.toInt()) < QUIET_LEVEL) quiet + 1 else 0
            if (count >= SEGMENT_SAMPLES || (count >= QUIET_AFTER_SAMPLES && quiet >= QUIET_SAMPLES)) {
                val segment = buffer.copyOf(count)
                count = 0; quiet = 0
                closed(segment)
            }
        }
        return !full
    }

    /** The open segment, which the caller recognizes last. */
    fun tail(): ShortArray = buffer.copyOf(count).also { clear() }

    fun clear() { buffer.fill(0, 0, count); count = 0; quiet = 0 }
}

/** 16-bit little-endian PCM as the base64 the JavaScript bridge carries. */
internal fun pcmBase64(samples: ShortArray): String {
    val bytes = ByteArray(samples.size * 2)
    for (i in samples.indices) {
        val value = samples[i].toInt()
        bytes[i * 2] = value.toByte(); bytes[i * 2 + 1] = (value shr 8).toByte()
    }
    return Base64.encodeToString(bytes, Base64.NO_WRAP)
}
