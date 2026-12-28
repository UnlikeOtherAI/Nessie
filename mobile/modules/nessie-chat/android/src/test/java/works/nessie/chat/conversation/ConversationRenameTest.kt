package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ConversationRenameTest {
    @Test fun onlySubmitAnEditToTheDisplayedName() {
        fun submit(value: String) = conversationRename(value, "Nová konverzace", "Aktuální")
        assertNull(submit(" Nová konverzace "))
        assertNull(submit("Aktuální "))
        assertNull(submit("   "))
        assertEquals("Plán", submit("  Plán  "))
    }

    @Test fun trimBeforeCountingUtf16Units() {
        val limit = "📝".repeat(40)
        assertEquals(limit, conversationRename(" $limit ", "Old", "Old"))
        assertNull(conversationRename(limit + "x", "Old", "Old"))
        assertNull(conversationRename("x".repeat(81), "Old", "Old"))
    }
}
