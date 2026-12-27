package works.nessie.chat

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DocsRenameDraftTest {
    @Test fun failedRenameKeepsInputAndOnlyAnExplicitRetryWritesAgain() = runBlocking {
        val draft = DocsRenameDraft("Receipts")
        val sent = mutableListOf<String>()
        draft.change("  Expenses  ")
        val saved = draft.save("Try again") { name ->
            sent.add(name)
            assertTrue(draft.saving)
            draft.change("Changed while saving")
            assertFalse(draft.save("Try again") { sent.add(it) })
            error("Refused")
        }
        assertFalse(saved)
        assertFalse(draft.saving)
        assertEquals("  Expenses  ", draft.name)
        assertEquals("Try again", draft.failure)
        draft.change("  ")
        assertNull(draft.failure)
        assertFalse(draft.save("Try again") { sent.add(it) })
        draft.change("Travel")
        assertTrue(draft.save("Try again") { sent.add(it) })
        assertNull(draft.failure)
        assertEquals(listOf("Expenses", "Travel"), sent)
    }
}
