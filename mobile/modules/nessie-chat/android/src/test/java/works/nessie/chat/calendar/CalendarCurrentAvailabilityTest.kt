package works.nessie.chat

import java.util.Date
import java.util.TimeZone
import org.junit.Assert.*
import org.junit.Test

class CalendarCurrentAvailabilityTest {
    private fun date(hour: Long) = Date(hour * 3_600_000)
    private fun block(start: Long, end: Long) = CalendarInterval(date(start), date(end))

    @Test
    fun mergesOverlappingAndConsecutiveBusyIntervalsWithoutBridgingGaps() {
        val busy = listOf(block(12, 13), block(9, 11), block(15, 16), block(10, 12))
        assertEquals(
            CalendarCurrentAvailability("now.busyUntil", date(13)),
            calendarCurrentAvailability(true, emptyList(), busy, null, date(10)),
        )
        assertEquals(
            CalendarCurrentAvailability("now.freeUntil", date(15)),
            calendarCurrentAvailability(true, emptyList(), busy, null, date(13), TimeZone.getTimeZone("UTC")),
        )
    }

    @Test
    fun prioritizesDisclosedAwayTimeAndSuppressesOtherStatusWhenDisconnected() {
        val away = listOf(block(9, 11), block(11, 12))
        val busy = listOf(block(9, 17))
        val expected = CalendarCurrentAvailability("now.awayUntil", date(12))
        assertEquals(expected, calendarCurrentAvailability(true, away, busy, null, date(10)))
        assertEquals(expected, calendarCurrentAvailability(false, away, busy, null, date(10)))
        assertNull(calendarCurrentAvailability(false, away, busy, null, date(12)))
    }

    @Test
    fun limitsFreeTimeToWorkingHoursAndShowsNextShiftWhenOutOfHours() {
        val fromNow = listOf(block(15, 17))
        assertEquals(
            CalendarCurrentAvailability("now.freeUntil", date(17)),
            calendarCurrentAvailability(true, emptyList(), listOf(block(18, 19)), fromNow, date(15)),
        )
        assertEquals(
            CalendarCurrentAvailability("now.notWorkingUntil", date(15)),
            calendarCurrentAvailability(true, emptyList(), emptyList(), fromNow, date(14)),
        )
        assertEquals(
            CalendarCurrentAvailability("notWorking"),
            calendarCurrentAvailability(true, emptyList(), emptyList(), emptyList(), date(14)),
        )
    }

    @Test
    fun freeTodayUsesViewerTimeZone() {
        val busy = listOf(block(24, 25))
        assertEquals(
            CalendarCurrentAvailability("now.freeToday"),
            calendarCurrentAvailability(true, emptyList(), busy, null, date(23), TimeZone.getTimeZone("UTC")),
        )
        assertEquals(
            CalendarCurrentAvailability("now.freeUntil", date(24)),
            calendarCurrentAvailability(true, emptyList(), busy, null, date(23), TimeZone.getTimeZone("GMT-08:00")),
        )
    }
}
