package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class ThreadInboxRefreshTest {
    private fun thread(root: String, reply: String = "reply-$root") =
        JSONObject().put("rootMessageId", root).put("latestReply", JSONObject().put("id", reply))

    private fun Feed.refresh(latest: Feed) = withLatestPage(latest, paged = true, kind = InboxFeedKind.Threads)
    private val old = Feed(listOf(thread("a"), thread("b"), thread("c"), thread("d")), "after-d", 7)

    @Test fun clearingUnreadElsewhereRetiresLoadedCardsAndCursor() {
        val cleared = Feed(emptyList(), null, 0)
        assertEquals(cleared, old.refresh(cleared))
        val one = Feed(listOf(thread("b")), null, 1)
        assertEquals(one, old.refresh(one))
    }

    @Test fun aThreadCanMoveUpWithoutRestoringReadCardsOrRepeatingItself() {
        val latest = Feed(listOf(thread("d", "new-reply"), thread("b")), "after-b", 6)
        val merged = old.refresh(latest)
        assertEquals(listOf("d", "b", "c"), merged.items.map { it.text("rootMessageId") })
        assertEquals("new-reply", merged.items.first().obj("latestReply").id)
        assertEquals("after-d", merged.next)
        assertEquals(6, merged.count)
    }

    @Test fun theSameRootWithANewerReplyIsNotTheOldPagingBoundary() {
        val latest = Feed(listOf(thread("d", "newest"), thread("c", "newer")), "after-newer", 7)
        assertEquals(latest, old.refresh(latest))
    }
}
