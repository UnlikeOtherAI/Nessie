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

    @Test fun keepsModelFavoritesOnlyForTheSameComputerThreadAndCatalogue() {
        val path = "/api/v1/executors/a/t3-sessions/t"
        fun response() = JSONObject().put("environmentId", "home").put("threadId", "t").put("catalogKey", "one")
        val model = JSONObject().put("provider", "work").put("model", "opus")
        val catalog = JSONObject().put("settings", JSONObject().put("favorites", JSONArray().put(model)))
        val held = devRefresh(path, response().put("catalog", catalog), response())
        assertEquals("one", devHeldCatalog(held))
        assertEquals(listOf(model), held.obj("catalog").obj("settings").rows("favorites"))
        for ((key, value) in listOf("environmentId" to "office", "threadId" to "b", "catalogKey" to "two")) {
            assertEquals("", devHeldCatalog(devRefresh(path, held, response().put(key, value))))
        }
        val unstarred = JSONObject().put("settings", JSONObject().put("favorites", JSONArray()))
        val refreshed = devRefresh(path, held, response().put("catalogKey", "two").put("catalog", unstarred))
        assertEquals("two", devHeldCatalog(refreshed))
        assertEquals(unstarred, refreshed.obj("catalog"))
    }

    @Test fun aCallKeepsItsOwnOutputWhenTheThreadInheritsAnItemWithTheSameId() {
        fun item(thread: String) = JSONObject().put("sourceThreadId", thread).put("sourceItemId", "m2")
        val rows = devJoin(listOf(item("parent")), listOf(item("a"), item("a").put("id", "local-projection")))
        assertEquals(listOf("parent:m2", "a:m2", "local-projection"), rows.rows().map(::devItemKey))
    }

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
