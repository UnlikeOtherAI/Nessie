package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The rules an open HTML file is edited by. mobile/test/docs-native/html-edit.swift holds the same cases. */
class DocsHtmlEditTest {
    private val first = DocsFileRevision("v1", 1, 0)
    private val next = DocsFileRevision("v1", 1, 1)
    private val last = DocsFileRevision("v2", 2, 0)

    @Test
    fun changesApartAreBothKept() {
        fun merged(base: String, mine: String, theirs: String) = DocsHtmlEdit.merged(base, mine, theirs)
        val base = "one two three"
        assertEquals("ONE two THREE", merged(base, "ONE two three", "one two THREE"))
        assertEquals("ONE two THREE", merged(base, "one two THREE", "ONE two three"))
        assertNull(merged(base, "one TWO three", "one 2 three"))
        assertEquals("one 2 three", merged(base, base, "one 2 three"))
        assertEquals("one 2 three", merged(base, "one 2 three", base))
        assertEquals("one 2 three", merged(base, "one 2 three", "one 2 three"))
        assertEquals("a😁b!", merged("a😀b", "a😁b", "a😀b!"))
        assertEquals("0a\r\nb1", merged("a\r\nb", "a\r\nb1", "0a\r\nb"))
    }

    @Test
    fun revisionsHaveAnOrder() {
        assertTrue(first.isOlderThan(next))
        assertFalse(next.isOlderThan(first))
        assertTrue(next.isOlderThan(last))
        assertFalse(last.isOlderThan(next))
        assertFalse(DocsFileRevision("x", 0, 0).isOlderThan(last))
    }

    @Test
    fun aSittingIsSavedAndSealedOnce() {
        val opened = DocsHtmlEdit(first, "one two three")
        assertNull(opened.upload())
        assertNull(opened.upload(seal = true))
        val typed = opened.type("ONE two three")
        val upload = checkNotNull(typed.upload())
        assertEquals("ONE two three" to first, upload.text to upload.base)
        val stored = typed.stored(upload, next)
        assertFalse(stored.isWaiting)
        assertNull(stored.unsaved)
        assertFalse(stored.wants(first))
        assertFalse(stored.wants(next))
        assertTrue(stored.wants(last))
        val seal = checkNotNull(stored.upload(seal = true))
        assertTrue(seal.seal)
        assertNull(stored.stored(seal, DocsFileRevision("v1", 1, 2)).upload(seal = true))
    }

    @Test
    fun wordsGoOnTopOfANewerVersionOrAreHeld() {
        val apart = DocsHtmlEdit(first, "ONE two three").type("ONE two three!").arrive(last, "ONE 2 three")
        assertEquals("ONE 2 three!", apart.draft)
        assertTrue(apart.isWaiting)
        val newest = DocsFileRevision("v3", 3, 0)
        val met = apart.type("ONE zwei three!").arrive(newest, "ONE dos three")
        assertEquals("ONE zwei three!" to "ONE dos three", met.held to met.draft)
        assertFalse(met.isWaiting)
        assertNull(met.upload())
        assertNull(met.review)
        assertEquals("ONE zwei three!", met.unsaved)
        val looked = met.type("ONE dos/zwei three")
        assertEquals(newest.key, looked.review)
        val settled = checkNotNull(looked.upload(review = looked.review))
        assertEquals("ONE dos/zwei three" to newest, settled.text to settled.base)
        val done = looked.stored(settled, DocsFileRevision("v3", 3, 1))
        assertNull(done.held)
        assertNull(done.unsaved)
        val again = looked.arrive(DocsFileRevision("v4", 4, 0), "ONE drei three")
        assertNull(again.review)
        assertEquals("ONE dos/zwei three" to "ONE zwei three!", again.heldAgain to again.held)
    }

    @Test
    fun agreeingWithTheNewerWordsNeedsNoSave() {
        val met = DocsHtmlEdit(first, "one").type("two").arrive(last, "three")
        val agreed = met.type("three!").type("three")
        assertNull(agreed.upload(review = agreed.review))
        assertNull(agreed.agreeing(agreed.review).held)
    }

    @Test
    fun wordsOfAnEarlierSittingComeBack() {
        val same = DocsHtmlEdit(first, "one").restore("one more", moved = false)
        assertTrue(same.isWaiting)
        assertEquals("one more", same.draft)
        val moved = DocsHtmlEdit(first, "one").restore("other", moved = true)
        assertEquals("other" to "one", moved.held to moved.draft)
    }
}
