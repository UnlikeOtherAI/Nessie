package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CalendarProjectsTest {
    @Test
    fun onlyAnEmptyConfirmedDirectoryOffersAPersonalCalendar() {
        val empty = JSONObject().put("accounts", JSONArray())
        val linked = JSONObject().put("accounts", JSONArray().put(JSONObject().put("state", "needs_permission")))
        assertNull(setupCalendarAccounts(Read(empty, loading = true)))
        assertNull(setupCalendarAccounts(Read(empty, loading = false, failed = true)))
        assertNull(setupCalendarAccounts(Read(JSONObject(), loading = false)))
        assertTrue(setupCalendarAccounts(Read(empty, loading = false))!!.isEmpty())
        assertEquals(1, setupCalendarAccounts(Read(linked, loading = false))!!.size)
    }

    @Test
    fun refreshRequiresAValidOwnerAndNeverConvertsAProjectCalendarToTeam() {
        val first = JSONObject().put("id", "first")
        val second = JSONObject().put("id", "second").put("viewerCanWrite", true)
        val archived = JSONObject().put("id", "old").put("archivedAt", "2026-11-01")
        assertTrue(CalendarProjects(listOf(first, second)).allows("first"))
        first.put("viewerCanWrite", false)
        val refreshed = CalendarProjects(listOf(second, first, archived))
        assertEquals(listOf("second"), refreshed.open.map { it.id })
        assertFalse(refreshed.allows("first"))
        assertFalse(CalendarProjects(emptyList()).allows("first"))
        assertTrue(refreshed.allows(""))
        assertTrue(refreshed.allows("second"))
    }
}
