package works.nessie.chat

import java.util.Calendar
import java.util.TimeZone
import org.junit.Assert.*
import org.junit.Test

class CalendarSchedulingTest {
    @Test
    fun onlyExplicitMeetingAccessOrAGuidedRefusalIsValid() {
        assertNull(MeetingAccess(null).refusal)
        assertEquals("no_provider", MeetingAccess("no_provider").refusal)
        for (reason in listOf("not_connected", "needs_permission", "needs_reauthorization", "ambiguous")) {
            assertEquals(reason, MeetingAccess(reason).refusal)
        }
        assertTrue(runCatching { MeetingAccess("connected") }.isFailure)
    }

    @Test
    fun distinguishesExplicitRejectionsFromUncertainMeetingOutcomes() {
        assertTrue(meetingWasRejected("HTTP_400", "VALIDATION_ERROR"))
        assertTrue(meetingWasRejected("HTTP_409", "CALENDAR_NOT_WRITABLE"))
        assertTrue(meetingWasRejected("HTTP_401", null))
        assertFalse(meetingWasRejected("HTTP_502", "CALENDAR_UNAVAILABLE"))
        assertFalse(meetingWasRejected("HTTP_409", null))
        assertFalse(meetingWasRejected("ERR_CHAT_NETWORK", null))
    }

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
