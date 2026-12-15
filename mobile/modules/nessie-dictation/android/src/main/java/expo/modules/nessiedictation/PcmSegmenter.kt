package expo.modules.nessiedictation

import android.util.Base64
import kotlin.math.abs

/**
 * One continuous dictation, cut for the engine by the rule Notes uses
 * on every platform: a segment closes at 15 s or more once 0.5 s of
 * near-silence (|s16| ≤ 327) has passed; at 30 s without such a pause it is
 * split at the quietest 20 ms of its last 5 s (see [split]). Only the open
 * segment is held, in memory; a dictation ends at an hour, without a split.
 * Not thread-safe: one audio worker feeds it.
 */
internal class PcmSegmenter(private val closed: (ShortArray) -> Unit) {
    companion object {
        const val RATE = 16000
        const val SEGMENT_SAMPLES = 30 * RATE
        const val QUIET_AFTER_SAMPLES = 15 * RATE
        const val QUIET_SAMPLES = RATE / 2
        /** 0.01 of full scale: |s16| ≤ 327. */
        const val QUIET_LEVEL = 327
        /** A cut at 30 s looks for the quietest 20 ms window in the last 5 s. */
        const val WINDOW_SAMPLES = 320
        const val SPLIT_SEARCH_SAMPLES = 5 * RATE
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
            quiet = if (abs(sample.toInt()) <= QUIET_LEVEL) quiet + 1 else 0
            if (count >= QUIET_AFTER_SAMPLES && quiet >= QUIET_SAMPLES) {
                val segment = buffer.copyOf(count)
                count = 0; quiet = 0
                closed(segment)
            } else if (count >= SEGMENT_SAMPLES) split()
        }
        return !full
    }

    /**
     * 30 s without a pause: cut at the centre of the quietest 20 ms window in
     * the last 5 s (windows slide one sample at a time; ties take the latest)
     * and carry what follows into the next segment, so no word is cut in half
     * and no sample is lost.
     */
    private fun split() {
        val first = count - SPLIT_SEARCH_SAMPLES
        val last = count - WINDOW_SAMPLES
        var sum = 0L
        for (i in first until first + WINDOW_SAMPLES) sum += abs(buffer[i].toInt())
        var best = sum; var bestStart = first
        for (start in first + 1..last) {
            sum += abs(buffer[start + WINDOW_SAMPLES - 1].toInt()) - abs(buffer[start - 1].toInt())
            if (sum <= best) { best = sum; bestStart = start }
        }
        val cut = bestStart + WINDOW_SAMPLES / 2
        val segment = buffer.copyOf(cut)
        val carried = count - cut
        System.arraycopy(buffer, cut, buffer, 0, carried)
        buffer.fill(0, carried, count)
        count = carried
        quiet = minOf(quiet, carried)
        closed(segment)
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
