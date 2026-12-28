package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class FeedPagingTest {
    private val key = InboxFeedKind.Alerts::key
    private fun page(next: String?, vararg names: String) =
        Feed(names.map { JSONObject().put("id", it) }, next, 8)

    @Test fun secondPageRetryKeepsRowsAndRequestsTheSameCursorAgain() {
        val state = FeedState()
        val first = page("older", "new", "one")
        state.more(first)
        val request = state.attempt
        val failed = Read<Feed>(loading = false, failed = true)
        val display = PagedFeed(failed, state.showing(failed, key), state)
        assertEquals(first, display.page)
        assertFalse(display.listRead.failed)
        assertTrue(display.hasFooter)
        assertTrue(display.read.failed)
        state.more(display.page)
        assertEquals("older", state.cursor)
        assertEquals(request + 1, state.attempt)
        val retried = state.showing(Read(page(null, "one", "two"), loading = false), key)
        assertEquals(listOf("new", "one", "two"), retried.items.map { it.id })
        assertNull(retried.next)
    }

    @Test fun aCachedContinuationOnlySuppliesItsOwnRows() {
        val state = FeedState()
        val next = Read(page("more", "two", "three"), loading = false)
        state.more(page("after-one", "read-elsewhere", "one"))
        assertEquals(4, state.showing(next, key).items.size)
        state.more(page("after-one", "fresh", "one"))
        assertEquals(listOf("fresh", "one", "two", "three"), state.showing(next, key).items.map { it.id })
        state.reset()
        assertNull(state.cursor)
        assertTrue(state.showing(Read(), key).items.isEmpty())
    }

    @Test fun firstPageFailureAndAccessLossAreNotContinuationErrors() {
        val state = FeedState()
        val failure = Read<Feed>(failed = true, loading = false)
        assertTrue(PagedFeed(failure, state.showing(failure, key), state).listRead.failed)
        state.more(page("older", "one"))
        val denied = failure.copy(accessLost = true)
        val display = PagedFeed(denied, state.showing(denied, key), state)
        assertTrue(display.listRead.failed)
        assertTrue(display.page.items.isEmpty())
        assertFalse(display.hasFooter)
    }
}
