package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MailDraftAdmissionTest {
    @Test fun onlyDefinitiveRejectionsReleaseTheFirstAttempt() {
        assertTrue(mailSendRejected(409, "STALE_DRAFT", false))
        assertFalse(mailSendRejected(409, "STALE_DRAFT", true))
        assertFalse(mailSendRejected(409, "SEND_KEY_REUSED", false))
        assertFalse(mailSendRejected(400, "DELIVERY_UNKNOWN", false))
        for (status in listOf(null, 408, 429, 502)) assertFalse(mailSendRejected(status, null, false))
    }

    @Test fun reopensTheSavedProviderDraftInsteadOfTheOriginalRouteDraft() {
        assertEquals("replacement", mailProviderDraftId("replacement", "route"))
        assertEquals("route", mailProviderDraftId(null, "route"))
        assertEquals("", mailProviderDraftId("", "route"))
    }

    @Test fun mailboxUncertaintyPreventsResendEvenWithoutAPollableId() {
        val id = "aa9ef115-cc8f-45f2-b14c-153120cfe86e"
        assertEquals(id, smtpReceiptId("mailbox", "DELIVERY_UNKNOWN", id))
        assertEquals("", smtpReceiptId("mailbox", "DELIVERY_UNKNOWN", null))
        assertEquals("", smtpReceiptId("mailbox", "DELIVERY_UNKNOWN", "../wrong"))
        assertEquals(null, smtpReceiptId("gmail", "DELIVERY_UNKNOWN", id))
        assertEquals(null, smtpReceiptId("mailbox", "INVALID_RECIPIENT", id))
    }

    @Test fun aDiscardedGmailDraftMayFailAtTheProviderOrInTheLocalLookup() {
        assertTrue(verifyMissingGmailAction("gmail", "HTTP_404", null))
        assertTrue(verifyMissingGmailAction("gmail", "HTTP_502", "PROVIDER_FAILED"))
        assertFalse(verifyMissingGmailAction("gmail", "HTTP_403", "PROVIDER_FAILED"))
        assertFalse(verifyMissingGmailAction("gmail", "HTTP_502", null))
        assertFalse(verifyMissingGmailAction("microsoft", "HTTP_404", null))
    }

    @Test fun gmailMustRoundTripTheBodyAndEveryLiveAttachment() {
        assertTrue(canEditGmailDraft(true, emptyList()))
        assertTrue(canEditGmailDraft(true, listOf("proof", "estimate")))
        assertFalse(canEditGmailDraft(false, emptyList()))
        assertFalse(canEditGmailDraft(true, listOf("proof", "")))
    }

    @Test fun previewUsesEscapedFieldsAndOmitsEmptyLines() {
        val text = "**Studio**\n\\{FULL\\_NAME\\}\n{PHONE}\n{EMAIL}"
        val values = mapOf("FULL_NAME" to "Maya", "EMAIL" to "maya@example.invalid")
        assertEquals("**Studio**\nMaya\nmaya@example.invalid", resolveSignature(text, values))
    }

    @Test fun proposedMailUsesOnlyCompleteIdentifiers() {
        assertTrue(mailIdentifier("5E26541C-70D7-428F-AC50-4C47254AD157"))
        assertFalse(mailIdentifier("1-1-1-1-1"))
        assertFalse(mailIdentifier("../card"))
    }

    @Test fun preservesOnlyTheResolvedProposalAndLeavesClearedFieldsEmpty() {
        val saved = mapOf("to" to "review@example.invalid", "body" to "Please review.")
        assertEquals(mapOf("toText" to "review@example.invalid", "ccText" to "", "bccText" to "",
            "subject" to "", "body" to "Please review."), mailProposalFields(saved::get))
        assertTrue(runCatching { mailProposalFields { 123 } }.isFailure)
    }

    @Test fun requiresBothSourceIdentifiersWhenKnown() {
        assertTrue(matchesMailSource("provider-id", "<original>", "provider-id", "<original>"))
        assertFalse(matchesMailSource("provider-id", "<original>", "another", "<original>"))
        assertFalse(matchesMailSource("provider-id", "<original>", "provider-id", "<another>"))
        assertTrue(matchesMailSource("", "<original>", "provider-id", "<original>"))
    }
}
