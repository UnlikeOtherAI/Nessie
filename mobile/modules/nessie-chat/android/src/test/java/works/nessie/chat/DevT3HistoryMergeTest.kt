package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class DevT3HistoryMergeTest {
    private fun snapshot(cursor: String, vararg ids: String): JSONObject =
        JSONObject().put("historyCursor", cursor).put("nextCursor", cursor)
            .put("hasMoreHistory", cursor.isNotEmpty())
            .put("items", JSONArray(ids.map { JSONObject().put("id", it) }))

    @Test fun fillsGapAndThenResumesOlderPagingWithoutDroppingRows() {
        val previous = snapshot("older", "a", "b")
        val fresh = devMergeT3History(previous, snapshot("gap", "e", "f"))
        assertEquals(listOf("a", "b", "e", "f"), fresh.rows("items").map(::devItemKey))
        assertEquals("gap", fresh.text("historyCursor"))

        val middle = devJoinT3History(fresh, snapshot("more-gap", "c", "d"))
        val polled = devMergeT3History(middle, snapshot("gap", "e", "f", "g"))
        assertEquals("more-gap", polled.text("historyCursor"))
        val joined = devJoinT3History(polled, snapshot("original-cursor", "a", "b"))
        assertEquals(listOf("a", "b", "c", "d", "e", "f", "g"), joined.rows("items").map(::devItemKey))
        assertEquals("older", joined.text("historyCursor"))
    }
}
