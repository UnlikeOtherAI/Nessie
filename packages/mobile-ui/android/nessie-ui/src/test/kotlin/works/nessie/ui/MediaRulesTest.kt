package works.nessie.ui

import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Test

class MediaRulesTest {
    @Test
    fun clocksGrowWithTheRecording() {
        assertEquals("0:00", mediaTime(0.0))
        assertEquals("0:07", mediaTime(7.9))
        assertEquals("12:05", mediaTime(725.0))
        assertEquals("1:02:03", mediaTime(3723.0))
        assertEquals("0:00", mediaTime(-3.0))
        assertEquals("0:00", mediaTime(Double.NaN))
    }

    @Test
    fun positionsStayInsideTheRecording() {
        assertEquals(0.0, mediaPosition(-1.0, 60.0), 0.0)
        assertEquals(60.0, mediaPosition(75.0, 60.0), 0.0)
        assertEquals(0.0, mediaPosition(5.0, 0.0), 0.0)
        assertEquals(0.25f, mediaFraction(15.0, 60.0), 0f)
        assertEquals(0f, mediaFraction(15.0, 0.0), 0f)
    }

    @Test
    fun aFingerOnTheTrackIsAPosition() {
        assertEquals(15.0, mediaPositionAt(50f, 200f, 60.0), 0.0)
        assertEquals(60.0, mediaPositionAt(260f, 200f, 60.0), 0.0)
        assertEquals(0.0, mediaPositionAt(50f, 0f, 60.0), 0.0)
    }

    @Test
    fun aScreenReaderMovesAtLeastOneStep() {
        assertEquals(5.0, mediaStep(40.0), 0.0)
        assertEquals(60.0, mediaStep(1200.0), 0.0)
        assertEquals(15.0, mediaStepped(10.0, 0.3f, 40.0), 0.0)
        assertEquals(5.0, mediaStepped(10.0, 0.2f, 40.0), 0.0)
        assertEquals(30.0, mediaStepped(10.0, 0.75f, 40.0), 0.0)
    }

    @Test
    fun speedsReadInTheLanguage() {
        assertEquals("1×", mediaSpeedText(1f, Locale.ENGLISH))
        assertEquals("1,25×", mediaSpeedText(1.25f, Locale.forLanguageTag("cs")))
    }
}
