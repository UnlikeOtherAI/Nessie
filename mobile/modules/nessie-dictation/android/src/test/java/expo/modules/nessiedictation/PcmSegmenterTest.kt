package expo.modules.nessiedictation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PcmSegmenterTest {
    private fun feed(segmenter: PcmSegmenter, value: Short, samples: Int, chunk: Int = 1024): Boolean {
        val buffer = ShortArray(chunk) { value }
        var left = samples
        while (left > 0) {
            val count = minOf(chunk, left)
            if (!segmenter.push(buffer, count)) return false
            left -= count
        }
        return true
    }

    @Test fun continuousSpeechClosesAtThirtySeconds() {
        val closed = mutableListOf<Int>()
        val segmenter = PcmSegmenter { closed += it.size }
        assertTrue(feed(segmenter, 2000, 75 * 16000))
        assertEquals(listOf(480_000, 480_000), closed)
        assertEquals(240_000, segmenter.tail().size)
        assertEquals(0, segmenter.tail().size)
        assertEquals(75L * 16000, segmenter.total)
    }

    @Test fun aPauseAfterFifteenSecondsClosesEarly() {
        val closed = mutableListOf<Int>()
        val segmenter = PcmSegmenter { closed += it.size }
        // A pause before 15 s does not close; half a second of quiet after it does.
        feed(segmenter, 2000, 5 * 16000); feed(segmenter, 0, 16000); feed(segmenter, 2000, 10 * 16000)
        assertTrue(closed.isEmpty())
        feed(segmenter, 327, 7999)
        assertTrue(closed.isEmpty())
        feed(segmenter, -327, 1)
        assertEquals(listOf(16 * 16000 + 8000), closed)
    }

    @Test fun samplesAtOnePercentAreNotQuiet() {
        val closed = mutableListOf<Int>()
        val segmenter = PcmSegmenter { closed += it.size }
        feed(segmenter, 2000, 16 * 16000); feed(segmenter, 328, 16000)
        assertTrue(closed.isEmpty())
    }

    @Test fun theHourIsTheLimitAndNothingPastItIsKept() {
        var closed = 0L
        val segmenter = PcmSegmenter { closed += it.size }
        assertFalse(feed(segmenter, 2000, 3600 * 16000 + 5000, chunk = 16000))
        assertTrue(segmenter.full)
        assertEquals(3600L * 16000, closed + segmenter.tail().size)
        assertFalse(segmenter.push(ShortArray(10), 10))
    }
}
