package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class ConversationMoveTest {
    @Test fun ambiguousResultsKeepTheOriginalPress() {
        val key = MoveKey("user/team/channel", "first", "thread")
        val request = ConversationMoves.start(key)
        for (code in listOf(null, 408, 429, 500, 503)) {
            assertNull(moveRefusal(code, "NOTHING_TO_MOVE"))
            assertEquals(request, ConversationMoves.start(key))
        }
        assertEquals("nothingToMove", moveRefusal(409, "NOTHING_TO_MOVE"))
        assertTrue(ConversationMoves.finish(key, request))
        assertNotEquals(request, ConversationMoves.start(key))
        ConversationMoves.retire("first")
    }

    @Test fun retirementDiscardsOnlyItsOwnRequestsAndRejectsLateDelivery() {
        val old = MoveKey("first-team", "old", "thread")
        val next = MoveKey("other-team", "new", "thread")
        val first = ConversationMoves.start(old)
        val second = ConversationMoves.start(next)
        assertNotEquals(first, second)
        ConversationMoves.retire("old")
        assertFalse(ConversationMoves.pending(old))
        assertFalse(ConversationMoves.finish(old, first))
        assertTrue(ConversationMoves.finish(next, second))
    }
}
