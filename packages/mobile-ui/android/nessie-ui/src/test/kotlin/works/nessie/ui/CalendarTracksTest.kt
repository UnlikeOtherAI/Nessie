package works.nessie.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class CalendarTracksTest {
    @Test
    fun separatesOverlapsAndReusesTrackAtTouchingEndpoint() {
        fun block(label: String, start: Double, end: Double) =
            NessieCalendarBlock(NessieCalendarSpan(start, end), label)
        val tracks = calendarTracks(listOf(
            block("Later", 0.5, 1.0), block("Overlap", 0.25, 0.75), block("First", -0.125, 0.5),
            block("Outside", 1.0, 1.2), block("Invalid", Double.NaN, 0.5), block("Empty", 0.5, 0.5),
        ))
        val labels = tracks.map { it.map { block -> block.label } }
        assertEquals(listOf(listOf("First", "Later"), listOf("Overlap")), labels)
        assertEquals(-0.125, tracks.first().first().span.start, 0.0)
    }
}
