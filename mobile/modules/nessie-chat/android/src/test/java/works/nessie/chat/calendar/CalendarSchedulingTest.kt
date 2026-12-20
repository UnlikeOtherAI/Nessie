package works.nessie.chat

import java.util.Calendar
import java.util.TimeZone
import org.junit.Assert.*
import org.junit.Test

class CalendarSchedulingTest {
    @Test
    fun sameDayAllDayEventSurvivesBothClockChanges() {
        val zone = TimeZone.getTimeZone("Europe/London")
        for ((month, day, hours) in listOf(Triple(2, 29, 23L), Triple(9, 25, 25L))) {
            val pick = Calendar.getInstance(zone).apply { set(2026, month, day, 12, 0) }.time
            val bounds = calendarBounds(pick, pick, true, zone)
            assertEquals(hours * 3600000L, bounds.end.time - bounds.start.time)
            assertEquals(bounds, calendarBounds(bounds.start, calendarLastDay(bounds.end, true), true, zone))
            assertEquals(pick, calendarLastDay(pick, false))
        }
    }

    @Test
    fun togglesCoworkersAndPreservesDistinctGuests() {
        val roster = setOf("alex", "sam", "jo")
        assertEquals("jo,sam", calendarSelection(roster, emptySet(), "alex"))
        assertEquals("alex,jo", calendarSelection(roster, setOf("jo"), "alex"))
        assertNull(calendarSelection(roster, setOf("sam", "jo"), "alex"))
        assertNull(calendarSelection(roster, setOf("alex"), "alex"))
        assertEquals(listOf("Sam@a.io", "alex@a.io"), guestAddresses("Sam@a.io; alex@a.io,\nsam@a.io"))
    }
}
