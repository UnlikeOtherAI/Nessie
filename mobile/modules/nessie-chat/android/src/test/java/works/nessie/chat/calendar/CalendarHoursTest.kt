package works.nessie.chat

import java.util.Date
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class CalendarHoursTest {
    @Test
    fun savingOneSettingPreservesOtherWarnings() {
        val failures = CalendarSaveFailures()
        failures.record(WORKING_HOURS, saved = false)
        failures.record(TIME_ZONE, saved = true)
        assertTrue(WORKING_HOURS in failures)
        failures.record(TIME_ZONE, saved = false)
        failures.record(WORKING_HOURS, saved = true)
        assertFalse(WORKING_HOURS in failures)
        assertTrue(TIME_ZONE in failures)
    }

    private fun setting(key: String, value: Any) = JSONObject().put("key", key).put("value", value)
    private fun reply(vararg settings: JSONObject) = JSONObject().put("settings", JSONArray(settings.toList()))
    private val week = workingWeek(mapOf("thu" to ("09:00" to "17:00")))

    @Test
    fun storesTheWeekAloneWithEveryDayNamed() {
        assertEquals(listOf("days"), week.keys().asSequence().toList())
        assertEquals(weekdays.toSet(), week.obj("days").keys().asSequence().toSet())
        assertTrue(week.obj("days").isNull("mon"))
        assertEquals("09:00", week.obj("days").obj("thu").text("start"))
    }

    @Test
    fun joinsTheWeekWithThePersonsZoneSoItFindsFreeTime() {
        val hours = ownWorkingHours(reply(
            setting(WORKING_HOURS, week), setting(TIME_ZONE, JSONObject().put("timeZone", "Europe/Prague")),
        ))
        // 1 January 1970 was a Thursday, and Prague was one hour ahead of UTC.
        val day = CalendarInterval(Date(0), Date(86_400_000))
        val person = JSONObject().put("calendar", "connected")
        assertEquals(listOf(CalendarInterval(Date(8 * 3_600_000L), Date(16 * 3_600_000L))),
            calendarFreeTime(listOf(person), hours, day, 60, Date(0)))
    }

    @Test
    fun aMissingWeekIsNoHoursAndAMissingZoneIsUtc() {
        assertNull(ownWorkingHours(reply(setting(WORKING_HOURS, JSONObject.NULL))))
        assertEquals("UTC", calendarZone(reply(setting(TIME_ZONE, JSONObject.NULL))))
        assertEquals("UTC", ownWorkingHours(reply(setting(WORKING_HOURS, week)))?.text("timeZone"))
    }

    @Test
    fun onlyTheReaderWithoutHoursIsGivenTheUsualOnes() {
        fun person(self: Boolean, hours: Any) = JSONObject().put("self", self).put("workingHours", hours)
        fun missing(vararg people: JSONObject) = hoursAreMissing(JSONObject().put("people", JSONArray(people.toList())))
        assertTrue(missing(person(true, JSONObject.NULL)))
        assertFalse(missing(person(true, week), person(false, JSONObject.NULL)))
        assertFalse("a week that does not name the reader says nothing", missing(person(false, JSONObject.NULL)))
    }

    @Test
    fun listsOnlyTimeOffThatHasNotEnded() {
        val entries = listOf("1970-01-02T00:00:00Z", "1970-01-05T00:00:00Z").map { JSONObject().put("end", it) }
        assertEquals(entries.drop(1), timeOffEndingAfter(entries, Date(2 * 86_400_000L)))
    }

    @Test
    fun checksGuestsBeforeAnythingIsSent() {
        assertTrue(guestsAreAddresses(emptyList()))
        assertTrue(guestsAreAddresses(listOf("alex@a.io", "sam.o+x@mail.example.com")))
        assertFalse(guestsAreAddresses(listOf("alex@a.io", "sam")))
        assertFalse(guestsAreAddresses(List(MEETING_MOST_GUESTS + 1) { "a$it@a.io" }))
    }

    @Test
    fun findsPeopleByPartOfTheirName() {
        val roster = listOf("Alex", "Sam").map { JSONObject().put("displayName", it) }
        assertEquals(roster.drop(1), calendarPeopleNamed(roster, " sA ") { it.text("displayName") })
        assertEquals(roster, calendarPeopleNamed(roster, " ") { it.text("displayName") })
    }
}
