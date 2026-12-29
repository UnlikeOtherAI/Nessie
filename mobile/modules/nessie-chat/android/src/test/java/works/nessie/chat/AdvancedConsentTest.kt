package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AdvancedConsentTest {
    @Test
    fun cancellationOnlyRetriesWhileTheRequestMightStillBeOpen() {
        assertEquals(ProgramCancellation.Retry, ProgramCancellation.afterFailure(IllegalStateException()))
        for (code in listOf("PAIRING_ALREADY_DECIDED", "AUTHORIZATION_REQUEST_INVALID")) {
            val ended = PageFailure("conflict", JSONObject().put("code", code))
            assertEquals(ProgramCancellation.Ended, ProgramCancellation.afterFailure(ended))
        }
    }

    @Test
    fun retryKeepsChoicesUnlessTheMailboxSelectionWasRefused() {
        val request = JSONObject("""{"requestedScopes":["mail_read","approvals_write"]}""")
        val review = AdvancedConsent()
        review.ask(request)
        review.hold("approvals_write", true)
        review.mailboxes = setOf("work")
        assertNull(review.recoverMailboxes(IllegalStateException(), "Choose again"))
        assertEquals(setOf("work"), review.mailboxes)
        assertEquals(0, review.mailVersion)

        val refused = PageFailure("conflict", JSONObject().put("code", "MAILBOX_SELECTION_INVALID"))
        assertEquals("Choose again", review.recoverMailboxes(refused, "Choose again"))
        assertEquals(emptySet<String>(), review.mailboxes)
        assertEquals(1, review.mailVersion)
        assertEquals(setOf("approvals_write"), review.chosenApprovals)

        review.mailboxes = setOf("updated")
        review.ask(request)
        assertEquals(emptySet<String>(), review.mailboxes)
        assertEquals(emptySet<String>(), review.chosenApprovals)
        assertEquals(listOf("mail_read"), review.granted)
    }
}
