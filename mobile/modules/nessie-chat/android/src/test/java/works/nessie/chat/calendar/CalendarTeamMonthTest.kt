package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** The team's month, a day at a time. The web's rules are in `admin/test/team-calendar-month.test.ts`. */
class CalendarTeamMonthTest {
    private val monday = planDay("2026-12-07")
    private val days = listOf(monday, monday.plusPlanDays(1), monday.plusPlanDays(5))
    private val now = monday.atPlanHour(7)
    private fun at(hour: Int, day: Int = 0) = wireTime(monday.plusPlanDays(day).atPlanHour(hour))
    private fun json(text: String) = JSONObject(text.replace('\'', '"'))
    private fun event(from: Int, to: Int, more: String = "") = "{'id':'e$from','start':'${at(from)}','end':'${at(to)}'$more}"
    private val hours = "{'timeZone':'${java.util.TimeZone.getDefault().id}','days':{" +
        weekdays.joinToString(",") { day -> "'$day':" + if (day in listOf("sat", "sun")) "null" else "{'start':'09:00','end':'17:00'}" } + "}}"
    private fun plan(events: String, off: String = "", given: String = hours) =
        teamMonthDays(json("{'userId':'a','events':[$events],'timeOff':[$off],'workingHours':$given}"), days)

    @Test
    fun aDayIsAsFullAsTheShareOfItsWorkingHoursThatIsTaken() {
        val busy = plan(event(9, 11, ",'title':'Demo'") + "," + event(10, 13, ",'title':'Fitting'"))
        assertEquals("taken twice is taken once", listOf(240, 0, 0), busy.map { it.minutes })
        assertEquals(0.5, busy[0].taken, 0.0)
        assertEquals(listOf("Demo", "Fitting"), busy[0].titles)
        assertEquals(listOf(false, false, true), busy.map { it.off })
        assertEquals("nobody is said not to work who set no hours", listOf(false, false, false), plan("", given = "null").map { it.off })
        assertEquals(0, plan(event(9, 17, ",'free':true"))[0].minutes)
        val fair = plan("{'id':'f','start':'2026-12-08','end':'2026-12-09','allDay':true,'title':'Trade fair'}")
        assertEquals(listOf(false, true, false), fair.map { it.allDay })
        assertEquals(listOf(240, 0, 0), teamMonthFree(listOf(CalendarInterval(monday.atPlanHour(9), monday.atPlanHour(11)),
            CalendarInterval(monday.atPlanHour(15), monday.atPlanHour(17))), days))
    }

    @Test
    fun somebodyIsAwayForTheirWholeWorkingDayOrForAPart() {
        assertEquals(listOf(TeamMonthDay.Away.Whole, null, null), plan("", off = event(9, 17)).map { it.away })
        assertEquals(TeamMonthDay.Away.Part, plan("", off = event(13, 17))[0].away)
        val holiday = plan("{'id':'h','start':'2026-12-07','end':'2026-12-09','allDay':true,'away':true,'title':'Holiday'}")
        assertEquals(listOf(TeamMonthDay.Away.Whole, TeamMonthDay.Away.Whole, null), holiday.map { it.away })
        assertEquals("being away is not being busy", 0, holiday[0].minutes)
    }

    @Test
    fun anAbsenceIsNamedOnceAndAJourneyIsFoldedIntoItsShift() {
        val calendars = listOf(json("{'id':'c1','kind':'team','events':[" +
            "{'id':'h','title':'Jo on holiday','away':true,'start':'${at(0)}','end':'${at(0, 1)}'}," +
            "{'id':'j','kind':'journey','shiftId':'s','title':'Drive','start':'${at(7)}','end':'${at(8)}'}]}"))
        val people = listOf(
            json("{'userId':'a','events':[{'id':'x','eventId':'h','away':true,'start':'${at(0)}','end':'${at(0, 1)}'}],'timeOff':[]}"),
            json("{'userId':'b','events':[{'id':'y','away':true,'start':'${at(0)}','end':'${at(0, 1)}'}]," +
                "'timeOff':[{'start':'${at(0, 1)}','end':'${at(0, 2)}'}]}"))
        val entries = teamMonthEntries(people, calendars, now, "No title") { it.text("userId") }
        assertEquals(listOf("b", "b", "Jo on holiday"), entries.map { it.title })
    }
}
