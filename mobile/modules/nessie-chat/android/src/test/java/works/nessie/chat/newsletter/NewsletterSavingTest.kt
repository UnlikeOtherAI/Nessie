package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class NewsletterSavingTest {
    private val initial = NewsletterSnapshot("before", "Proofs", "This week")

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
}
