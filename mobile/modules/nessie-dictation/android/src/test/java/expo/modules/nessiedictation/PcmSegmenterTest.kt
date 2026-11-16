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

    @Test fun evenSpeechSplitsAtTheLatestWindowCentreAndCarriesTheRest() {
        val closed = mutableListOf<Int>()
        val segmenter = PcmSegmenter { closed += it.size }
        assertTrue(feed(segmenter, 2000, 75 * 16000))
        // Every window ties, so the latest wins: cut at 480000 - 320 + 160.
        assertEquals(listOf(479_840, 479_840), closed)
        assertEquals(240_320, segmenter.tail().size)
        assertEquals(0, segmenter.tail().size)
        assertEquals(75L * 16000, segmenter.total)
    }

    @Test fun thirtySecondsWithoutAPauseSplitsAtTheQuietestTwentyMillisecondsAndLosesNothing() {
        val parts = mutableListOf<ShortArray>()
        val segmenter = PcmSegmenter { parts += it }
        val audio = ShortArray(31 * 16000) { i -> if (i in 470_000 until 470_320) 400 else (1000 + i % 7).toShort() }
        // A softer dip outside the last 5 s is ignored.
        for (i in 390_000 until 390_320) audio[i] = 0
        assertTrue(segmenter.push(audio, audio.size))
        assertEquals(1, parts.size)
        assertEquals(470_160, parts[0].size)
        val tail = segmenter.tail()
        assertEquals(audio.size, parts[0].size + tail.size)
        assertEquals(audio.toList(), (parts[0] + tail).toList())
    }

    @Test fun aShortPauseAtThirtySecondsIsWhereTheSplitFalls() {
        val closed = mutableListOf<Int>()
        val segmenter = PcmSegmenter { closed += it.size }
        feed(segmenter, 2000, 30 * 16000 - 400)
        // 400 quiet samples end the segment: the quietest window is the latest one inside them.
        feed(segmenter, 0, 400)
        assertEquals(listOf(479_840), closed)
        // The next segment starts from the 160 carried samples and still closes on a pause.
        feed(segmenter, 2000, 15 * 16000); feed(segmenter, 0, 7999)
        assertEquals(1, closed.size)
        feed(segmenter, 0, 1)
        assertEquals(2, closed.size)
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
        feed(segmenter, 2000, 16 * 16000); feed(segmenter, 328, 13 * 16000)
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
