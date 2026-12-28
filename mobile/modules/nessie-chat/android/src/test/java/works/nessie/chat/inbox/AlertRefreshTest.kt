package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class AlertRefreshTest {
    private fun Feed.withLatestAlerts(latest: Feed, paged: Boolean) =
        withLatestPage(latest, paged, InboxFeedKind.Alerts)
    private fun row(id: String) = JSONObject().put("id", id)
    private val paged = Feed(listOf(row("one"), row("two"), row("three")), "fourth", 7)

    @Test fun completeReadReplacesOlderPagesEvenWithoutASummary() {
        val empty = Feed(emptyList(), null, -1)
        val one = Feed(listOf(row("last")), null, 1)
        assertEquals(empty, paged.withLatestAlerts(empty, paged = true))
        assertEquals(one, paged.withLatestAlerts(one, paged = true))
    }

    @Test fun partialReadKeepsOlderRowsOnceAndTheirCursor() {
        val latest = Feed(listOf(row("new"), row("one")), "second", 8)
        val merged = paged.withLatestAlerts(latest, paged = true)
        assertEquals(listOf("new", "one", "two", "three"), merged.items.map { it.id })
        assertEquals("fourth", merged.next)
        assertEquals(8, merged.count)
        assertEquals(latest, paged.withLatestAlerts(latest, paged = false))
    }

    @Test fun rowsReadElsewhereDoNotReappearBelowTheRefreshedPage() {
        val latest = Feed(listOf(row("new"), row("two")), "third", 6)
        val merged = paged.withLatestAlerts(latest, paged = true)
        assertEquals(listOf("new", "two", "three"), merged.items.map { it.id })
        assertEquals("fourth", merged.next)
        val again = Feed(listOf(row("newer"), row("new")), "second", 7)
        assertEquals(listOf("newer", "new", "two", "three"),
            merged.withLatestAlerts(again, paged = true).items.map { it.id })
    }

    @Test fun disjointPageContinuesFromTheNewCursor() {
        val latest = Feed(listOf(row("newer"), row("new")), "between", 12)
        assertEquals(latest, paged.withLatestAlerts(latest, paged = true))
    }
}
