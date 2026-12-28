package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ChannelTreeTest {
    @Test fun olderPageCanBeRetriedWithoutReopeningTheBranch() {
        val branch = TreeBranch(TreeHost("agent", "room", "Local"))
        branch.chats = TreeHalf(depth = 1)
        branch.ongoing = TreeHalf(cursor = "earlier", depth = 1)
        assertFalse(branch.nothingYet)
        val row = JSONObject().put("id", "new")
        val loaded = branch.ongoing.copy(rows = listOf(row), loading = true)
        branch.ongoing = loaded.afterFailure(PageFailure("HTTP_503"), appending = true)
        assertTrue(branch.ongoing.retryMore)
        assertEquals("earlier", branch.ongoing.cursor)
        assertEquals(listOf(row), branch.ongoingRows)
        assertFalse(branch.ongoing.loading)
        assertFalse(loaded.afterFailure(PageFailure("HTTP_503"), appending = false).retryMore)
    }

    @Test fun refusalHidesThePageAndThePinnedConversation() {
        val branch = TreeBranch(TreeHost("agent", "room", "Local"))
        branch.standing = JSONObject().put("id", "pinned")
        branch.ongoing = TreeHalf(depth = 1)
        val loaded = TreeHalf(listOf(JSONObject().put("id", "new")), cursor = "earlier", depth = 1)
        for (status in listOf(401, 403, 404)) {
            branch.chats = loaded.afterFailure(PageFailure("HTTP_$status"), appending = true)
            assertTrue(branch.chats.unknown)
            assertTrue(branch.chatRows.isEmpty())
            assertFalse(branch.moreChats)
            assertFalse(branch.chats.retryMore)
            assertFalse(branch.nothingYet)
        }
    }
}
