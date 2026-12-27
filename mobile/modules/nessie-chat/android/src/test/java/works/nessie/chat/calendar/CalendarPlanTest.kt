package works.nessie.chat

import java.util.Date
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** The rules of a person's days and a team's shifts, without a screen. The web's are in `admin/test/calendar-plan.test.ts`. */
class CalendarPlanTest {
    private val monday = planDay("2026-12-07")
    private val now = monday.atPlanHour(7)
    private fun at(hour: Int, day: Date = monday) = wireTime(day.atPlanHour(hour))
    private fun json(text: String) = JSONObject(text.replace('\'', '"'))
    private fun shift(id: String, from: Int, to: Int, people: String, more: String = "", day: Date = monday) = json(
        "{'id':'$id','calendarId':'c1','kind':'shift','title':'Fit kitchen','start':'${at(from, day)}','end':'${at(to, day)}'," +
            "'allDay':false,'attendees':[$people],'answers':[],'bookables':[]$more}")

    private val hours = json("{'timeZone':'${java.util.TimeZone.getDefault().id}','days':{" +
        weekdays.joinToString(",") { day -> "'$day':" + if (day in listOf("sat", "sun")) "null" else "{'start':'09:00','end':'17:00'}" } + "}}")

    @Test
    fun aShiftFixesOneEndOfEachJourney() {
        val there = PlanFields("journey", false, "there")
        val back = PlanFields("journey", false, "back")
        val separate = PlanFields("journey", false)
        assertTrue(there.editableStart && !there.editableEnd && !there.people)
        assertTrue(!back.editableStart && back.editableEnd && !back.people)
        assertEquals("field.driver", there.lead)
        assertTrue(separate.editableStart && separate.editableEnd && separate.people)
    }

    @Test
    fun onlyUnattemptedWeeksRemainSelectedAfterAPartialCopy() {
        val first = monday.plusPlanDays(7)
        val second = monday.plusPlanDays(14)
        val third = monday.plusPlanDays(21)
        val start = CalendarWeekCopy(setOf(first)).toggle(second).toggle(third)
        val partial = start.finish(first, 4).finish(second, null).toggle(first)
        assertEquals(setOf(third), partial.chosen)
        assertEquals(mapOf(first to 4), partial.completed)
        val retry = partial.toggle(second)
        assertEquals(setOf(second, third), retry.chosen)
        val confirmed = retry.finish(second, 0).toggle(second)
        assertEquals(setOf(third), confirmed.chosen)
        assertEquals(mapOf(first to 4, second to 0), confirmed.completed)
    }

    @Test
    fun aPlannedShiftIsShownOnceAndWaitsForItsAnswer() {
        val event = shift("e1", 8, 16, "'me'")
        val week = json("{'people':[{'self':true,'userId':'me','events':[{'id':'x1','eventId':'e1','start':'${at(8)}','end':'${at(16)}'}," +
            "{'id':'g1','title':'Dentist','start':'${at(17)}','end':'${at(18)}'}]}],'mine':[],'calendars':[],'items':[]}")
        week.getJSONArray("mine").put(event)
        val entries = ownPlan(week, "No title", "Busy", "Away", now)
        assertEquals(listOf("Fit kitchen", "Dentist"), entriesOn(entries, monday).map { it.title })
        assertTrue(entries.first { it.id == "e1" }.unanswered)
        assertFalse(awaitsAnswer(event, "somebody", now))
        assertFalse("over", awaitsAnswer(event, "me", monday.plusPlanDays(2)))
    }

    /** An hour east of the reader, five and eleven hours west of them, and in their own zone. */
    @Test
    fun wholeDaysWrittenInAnotherZoneAreTheSameDaysHere() {
        val until = monday.plusPlanDays(2)
        fun span(hours: Int, allDay: Boolean = true) = calendarEventInterval(json(
            "{'start':'${wireTime(Date(monday.time + hours * 3_600_000L))}'," +
                "'end':'${wireTime(Date(until.time + hours * 3_600_000L))}','allDay':$allDay}"))
        for (hours in listOf(-1, 5, 11, 0)) assertEquals(CalendarInterval(monday, until), span(hours))
        assertEquals("what has an hour keeps it", Date(monday.time - 3_600_000L), span(-1, allDay = false)?.start)
    }

    @Test
    fun findsTheNextStretchThatHoldsTheTime() {
        val entry = planEntry(shift("e1", 9, 16, "'me'"), "me", now)!!
        assertEquals(CalendarInterval(monday.atPlanHour(16), monday.atPlanHour(17)), nextGap(listOf(entry), null, now, 7, 60))
        assertEquals(monday.plusPlanDays(1).atPlanHour(9), nextGap(listOf(entry), null, now, 7, 120)?.start)
        assertNull(nextGap(listOf(entry), null, now, 1, 120))
        val draft = planEntry(shift("e2", 9, 16, "'me'", ",'draft':true"), "me", now)!!
        assertEquals("a draft takes nobody's time", monday.atPlanHour(9), nextGap(listOf(draft), null, now, 7, 60)?.start)
    }

    @Test
    fun aRowForEverybodyAndOneForWhatIsStillOpen() {
        val schedule = json("{'people':[{'userId':'a','displayName':'Alex'},{'userId':'b','displayName':'Bo'}],'crews':[],'bookables':[]}")
        val event = shift("e1", 8, 16, "'a'", ",'headcount':2")
        val rows = shiftRows(schedule, listOf(event), "person")
        assertEquals(listOf(OPEN_ROW, "a", "b"), rows.map { it.key })
        assertEquals(listOf(1, 1, 0), rows.map { it.events.size })
        assertEquals(1, openPlaces(event))
        val declined = shift("e2", 8, 16, "'a'", ",'headcount':1").also {
            it.getJSONArray("answers").put(json("{'userId':'a','answer':'declined'}"))
        }
        assertEquals("nobody is coming", 1, openPlaces(declined))
        assertEquals("work with no crew has its own row", listOf(OPEN_ROW, NONE_ROW),
            shiftRows(schedule, listOf(event), "crew").map { it.key })
        // Work with nobody on it is never left off: it has a row, and a journey stands beside its shift.
        val bare = shiftRows(schedule, listOf(
            shift("s2", 8, 16, "", ",'headcount':2"), shift("j2", 7, 8, "", ",'shiftId':'s2','leg':'there'"),
            shift("s3", 8, 16, ""), shift("j3", 7, 8, "", ",'shiftId':'s3','leg':'there'"), shift("s4", 8, 16, "'gone'")), "person")
        assertEquals(listOf(OPEN_ROW, NONE_ROW, "a", "b"), bare.map { it.key })
        assertEquals(listOf(listOf("s2", "j2"), listOf("s3", "j3", "s4"), emptyList(), emptyList()),
            bare.map { row -> row.events.map { it.id } })
    }

    @Test
    fun timeCountedTwiceOnTheClockIsCountedOnce() {
        val day = CalendarInterval(monday, monday.plusPlanDays(1))
        val shifts = listOf(shift("e1", 8, 12, "'a'", ",'breakMinutes':30"), shift("e2", 11, 14, "'a'"))
        assertEquals(5 * 60 + 30, plannedMinutes(shifts, "a", day))
    }

    @Test
    fun aClashWithAnotherCalendarIsFoundForWhoeverIsComing() {
        val event = shift("e1", 8, 16, "'a','b'").also {
            it.getJSONArray("answers").put(json("{'userId':'b','answer':'declined'}"))
        }
        val dentist = "{'id':'g1','start':'${at(9)}','end':'${at(10)}'"
        val week = listOf(json("{'userId':'a','events':[$dentist}]}"), json("{'userId':'b','events':[$dentist}]}"))
        assertEquals(listOf("a"), busyChecks(listOf(event), listOf("a", "b"), week).map { it.text("userId") })
        val free = listOf(json("{'userId':'a','events':[$dentist,'free':true}]}"))
        assertTrue(busyChecks(listOf(event), listOf("a"), free).isEmpty())
        // The way there caught in the same clash marks the journey, and a list says it once.
        val way = shift("j1", 8, 10, "'a'", ",'shiftId':'e1','leg':'there'")
        val both = busyChecks(listOf(way, event), listOf("a", "b"), week)
        assertEquals(listOf("e1", "j1"), both.map { it.text("eventId") })
        assertEquals(listOf("e1"), listedChecks(both).map { it.text("eventId") })
        // A month's day names the shift, and a journey only on a day its shift is not on.
        val entries = listOf(way, event).mapNotNull { planEntry(it, "a", now) }
        assertEquals(listOf("e1"), plannedWork(entries).map { it.id })
        assertEquals(listOf("j1"), plannedWork(entries.take(1)).map { it.id })
    }

    private fun form(kind: String = "shift") =
        PlanForm(kind, "c1", monday.atPlanHour(8), monday.atPlanHour(16), title = "Fit kitchen")

    @Test
    fun aCrewBringsItsPeopleAndTakesTheOnesBeforeItAway() {
        val around = PlanAround(json("{'calendars':[],'people':[],'places':[],'travel':[],'bookables':[],'crews':[" +
            "{'id':'x','members':['a','b'],'leadUserId':'a','bookableIds':['van']}," +
            "{'id':'y','members':['c'],'leadUserId':'','bookableIds':[]}]}"))
        val first = around.withCrew(form().copy(attendees = listOf("z")), "x")
        assertEquals(listOf("a", "b", "z"), first.attendees)
        assertEquals("a", first.lead)
        assertEquals(listOf("van"), first.bookables)
        val second = around.withCrew(first, "y")
        assertEquals(listOf("c", "z"), second.attendees)
        assertTrue(second.bookables.isEmpty())
        val none = around.withCrew(first, "")
        assertEquals("without a crew only the people named one by one are left", listOf("z"), none.attendees)
        assertEquals("", none.lead)
        assertTrue(none.bookables.isEmpty())
    }

    @Test
    fun saysWhatIsStillMissing() {
        assertNull(planProblem(form(), false))
        assertEquals("title", planProblem(form().copy(title = " "), false))
        assertEquals("time", planProblem(form().copy(end = monday.atPlanHour(8)), false))
        assertEquals("travel", planProblem(form().copy(there = PlanTravel(on = true, minutes = "0")), false))
        assertNull("travel only counts where it is asked for",
            planProblem(form("event").copy(there = PlanTravel(on = true, minutes = "0")), false))
        val weekly = form().repeat.copy(every = "week")
        assertNull(planProblem(form().copy(repeat = weekly), false))
        assertEquals("repeat", planProblem(form().copy(repeat = weekly.copy(days = emptyList())), false))
        assertEquals("repeat", planProblem(form().copy(repeat = weekly.copy(until = "2026-12-07")), false))
        assertEquals("other", planProblem(form().copy(headcount = "two"), false))
    }

    @Test
    fun sendsWhatThatKindHasAndOnlyWhatChanged() {
        val body = planBody(form().copy(attendees = listOf("a"), headcount = "2", lead = "a"), false, true)
        assertEquals("2", body.get("headcount").toString())
        assertTrue(body.optBoolean("draft"))
        val own = planBody(form("block").copy(attendees = listOf("a"), headcount = "2"), true, true)
        assertEquals("nobody else on one's own calendar", 0, own.getJSONArray("attendees").length())
        assertTrue(own.isNull("headcount"))
        assertFalse(own.has("draft"))
        assertEquals(0, planPatch(form(), form(), false, "one", false).length())
        val moved = planPatch(form(), form().withStart(monday.atPlanHour(9)), false, "following", false)
        assertEquals(setOf("start", "end", "scope"), moved.keys().asSequence().toSet())
        assertEquals("the length is kept", at(17), moved.getString("end"))
    }

    /** The clocks go back on 25 October 2026: that Sunday has 25 hours. */
    @Test
    fun wholeDaysMovedAcrossAClockChangeStayAsManyDays() {
        val zone = java.util.TimeZone.getDefault()
        java.util.TimeZone.setDefault(java.util.TimeZone.getTimeZone("Europe/Prague"))
        try {
            val holiday = PlanForm("event", "c1", planDay("2026-10-24"), planDay("2026-10-26"), allDay = true)
            val moved = holiday.withStart(planDay("2026-11-02"))
            assertEquals("2026-11-04", planDayKey(moved.end))
            val there = moved.withStart(planDay("2026-10-24"))
            assertEquals("2026-10-26", planDayKey(there.end))
        } finally {
            java.util.TimeZone.setDefault(zone)
        }
    }

    @Test
    fun aRepeatOnItsOwnDayFollowsANewStart() {
        val repeat = PlanRepeat(every = "week", days = listOf("mon"), until = "2027-01-31")
        assertEquals(listOf("tue"), form().copy(repeat = repeat).withStart(monday.plusPlanDays(1).atPlanHour(8)).repeat.days)
        val both = repeat.copy(days = listOf("mon", "thu"))
        assertEquals(both.days, form().copy(repeat = both).withStart(monday.plusPlanDays(1).atPlanHour(8)).repeat.days)
    }

    @Test
    fun theBellOpensTheShiftOrTheCalendar() {
        assertEquals("/calendar/events/e1", alertDestination(json("{'kind':'calendar_shift','calendarShift':{'eventId':'e1'}}")))
        assertEquals("/calendar", alertDestination(json("{'kind':'calendar_shift','calendarShift':{'eventId':null}}")))
    }

    private fun keys(days: List<Date>) = listOf(planDayKey(days.first()), planDayKey(days.last()))

    @Test
    fun aViewCoversItsDaysAndTheWeeksADayIsChosenFrom() {
        val day = planDay("2026-12-10")
        assertEquals("a view nobody has is the usual one", "day", PlanRange.of(mapOf("view" to "agenda"), "day").view)
        assertEquals(listOf("2026-12-07", "2026-12-13"), keys(PlanRange("day", day).weeks))
        assertEquals(listOf("2026-11-30", "2027-01-03"), keys(PlanRange("month", day).weeks))
        assertEquals(31, PlanRange("month", day).days.size)
        assertEquals(listOf("2026-12-10", "2027-01-06"), keys(PlanRange("list", day).days))
        assertEquals("a shorter month ends on its last day", "2027-02-28",
            planDayKey(PlanRange("month", planDay("2027-01-31")).move(1)))
        assertEquals(listOf(false, true, true, false), PlanRange.views.map { PlanRange(it, day).showsToday(now) })
        assertEquals("a list that starts today", true, PlanRange("list", monday).showsToday(now))
        assertEquals("today, while it is on screen", monday, PlanRange("week", day).newDay(now))
        assertEquals("the chosen day", day, PlanRange("month", day).newDay(now))
    }

    @Test
    fun daysBesideEachOtherShowTheHoursWorthDrawing() {
        val next = monday.plusPlanDays(1)
        val alone = PlanAxis.of(listOf(monday), emptyList())
        assertEquals(7 to 18, alone.from to alone.until)
        assertEquals(listOf(9, 12, 15).map(monday::atPlanHour), alone.marks)
        val night = PlanAxis.of(listOf(monday, next), listOf(CalendarInterval(monday.atPlanHour(22), next.atPlanHour(6))))
        assertEquals("a night shift needs both ends of the day", 0 to 24, night.from to night.until)
        assertEquals(0.5, night.at(next), 0.0)
        assertEquals(0.75, night.at(next.atPlanHour(12)), 0.0)
        assertEquals(0.5, night.only(next).at(next.atPlanHour(12)), 0.0)
        assertEquals("after hours stands at their edge", 0.5,
            PlanAxis.of(listOf(monday, next), emptyList()).at(monday.atPlanHour(23)), 0.0)
        val board = PlanAxis.of(List(4, monday::plusPlanDays), emptyList())
        assertEquals("on a board a shift takes its day whole", 0.25..0.5,
            board.cells(next.atPlanHour(8), next.atPlanHour(16)))
        assertEquals("two whole days end with the second", 0.0..0.5, board.cells(monday, monday.plusPlanDays(2)))
        assertEquals("a night is on both of its days", 0.5..1.0,
            board.cells(monday.plusPlanDays(2).atPlanHour(22), monday.plusPlanDays(3).atPlanHour(6)))
    }

    @Test
    fun asksWhatAShiftWouldRunIntoWhileItIsWritten() {
        val named = form().copy(attendees = listOf("a"))
        assertEquals("a", planTrying(named, null, false)!!.getJSONArray("attendees").getString(0))
        assertEquals("e1", planTrying(named, "e1", false)!!.getString("eventId"))
        assertNull(planTrying(named, null, true))
        assertNull(planTrying(form("event"), null, false))
        assertNull(planTrying(named.copy(end = named.start), null, false))
    }

    @Test
    fun aClashWithSomethingOnADayNotShownIsSaidHere() {
        val checks = listOf(json("{'eventId':'e1','otherEventId':'e0','repeats':true}"),
            json("{'eventId':'e1','otherEventId':'e2','repeats':true}"))
        assertEquals(listOf("e0"), listedChecks(checks, setOf("e1", "e2")).map { it.text("otherEventId") })
    }

    @Test
    fun knowsTheWorkingTimeLeftToday() {
        val entry = planEntry(shift("e1", 9, 12, "'me'"), "me", now)!!
        assertEquals(5 * 60, freeMinutesOn(listOf(entry), hours, monday, now))
        assertNull("not a working day", freeMinutesOn(listOf(entry), hours, monday.plusPlanDays(5), now))
    }
}
