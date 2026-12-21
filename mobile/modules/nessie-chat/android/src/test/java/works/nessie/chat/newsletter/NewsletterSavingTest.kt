package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class NewsletterSavingTest {
    private val initial = NewsletterSnapshot("before", "Proofs", "This week")

    @Test fun onlyCurrentListsCanBeSelectedWhenCreatingACampaignOrSignupForm() {
        val lists = listOf("a" to "Studio", "b" to "News")
        assertEquals("a", newsletterAudience("a", null, lists))
        assertEquals("b", newsletterAudience("a", "b", lists))
        assertEquals("", newsletterAudience("a", "", lists))
        assertEquals("", newsletterAudience("absent", null, lists))
        assertEquals("", newsletterAudience("a", "b", lists.take(1)))
    }

    @Test fun autosavePatchesOnlyEditedMetadata() {
        assertEquals(emptyMap<String, String>(), initial.copy(body = "new").changedFields(initial))
        assertEquals(mapOf("subject" to "Issue 2"), initial.copy(subject = "Issue 2").changedFields(initial))
        assertEquals(mapOf("previewText" to ""), initial.copy(intro = "").changedFields(initial))
    }

    @Test fun aSaveReceiptCannotOverwriteLaterChanges() {
        val sent = NewsletterSnapshot("first", "Studio ", "April ")
        val received = NewsletterSnapshot("first", "Studio", "April")
        val current = sent.copy(body = "second", subject = "Studio review")
        val merged = current.reconcile(sent, received)
        assertEquals(NewsletterSnapshot("second", "Studio review", "April"), merged)
        assertEquals(mapOf("subject" to "Studio review"), merged.changedFields(received))
    }

    @Test fun doneCanJoinAnAutosaveWithoutStartingASecondWriter() {
        var editor = initial.copy(subject = "First")
        var saved = initial
        var leaving = false
        val requests = mutableListOf<String>()
        writeNewsletterEdits({ leaving }, { editor }, { saved }) { sent ->
            requests.add(sent.subject)
            if (!leaving) {
                leaving = true
                editor = editor.copy(subject = "Second")
            }
            saved = sent
        }
        assertEquals(listOf("First", "Second"), requests)
        assertEquals(editor, saved)
    }

    @Test fun doneDrainsLaterEditsButOrdinaryAutosaveReturnsAfterOneReceipt() {
        val first = initial.copy(body = "one")
        val second = first.copy(subject = "two")
        for (done in listOf(true, false)) {
            var editor = first
            var saved = initial
            val requests = mutableListOf<NewsletterSnapshot>()
            writeNewsletterEdits({ done }, { editor }, { saved }) { sent ->
                requests.add(sent)
                editor = second
                saved = sent
            }
            assertEquals(if (done) listOf(first, second) else listOf(first), requests)
        }
    }
}
