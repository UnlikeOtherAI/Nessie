package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PageBackActionsTest {
    @Test fun onlyTheCurrentReaderCanConsumeBack() {
        var closed = 0
        val old = PageBackActions.register("mail-reader") { error("retired reader") }
        val remove = PageBackActions.register("mail-reader") { closed++; true }
        try {
            old()
            assertFalse(PageBackActions.consume("other-owner"))
            assertTrue(PageBackActions.consume("mail-reader"))
            assertEquals(1, closed)
        } finally {
            remove()
        }
        assertFalse(PageBackActions.consume("mail-reader"))
    }

    @Test fun theNewestReaderAnswersAndTheOneBeforeItIsKept() {
        val answered = mutableListOf<String>()
        val reader = PageBackActions.register("tablet") { answered.add("reader") }
        val search = PageBackActions.register("tablet") { answered.add("search") }
        try {
            assertTrue(PageBackActions.consume("tablet"))
            search()
            assertTrue(PageBackActions.consume("tablet"))
            assertEquals(listOf("search", "reader"), answered)
        } finally {
            search()
            reader()
        }
    }
}
