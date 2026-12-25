package works.nessie.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ColorMathTest {
    @Test
    fun hexIsWrittenOneWayAndAnythingElseIsRefused() {
        assertEquals("#aabbcc", NessieColorMath.normalise(" ABC "))
        assertEquals("#2563eb", NessieColorMath.normalise("#2563EB"))
        for (text in listOf("", "#", "#12", "#12345", "#1234567", "blue", "#gggggg")) {
            assertNull(text, NessieColorMath.normalise(text))
        }
    }

    @Test
    fun aColourSurvivesTheTripThroughHsl() {
        for (hex in listOf("#000000", "#ffffff", "#808080", "#2563eb", "#eb9742", "#54b87a", "#d57578")) {
            assertEquals(hex, NessieColorMath.hex(NessieColorMath.hsl(hex)))
        }
    }

    @Test
    fun contrastRunsFromOneToTwentyOne() {
        assertEquals(21.0, NessieColorMath.contrast("#000000", "#ffffff"), 0.001)
        assertEquals(1.0, NessieColorMath.contrast("#2563eb", "#2563eb"), 0.001)
    }
}
