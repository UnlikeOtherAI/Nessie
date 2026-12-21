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

    @Test fun requiresBothSourceIdentifiersWhenKnown() {
        assertTrue(matchesMailSource("provider-id", "<original>", "provider-id", "<original>"))
        assertFalse(matchesMailSource("provider-id", "<original>", "another", "<original>"))
        assertFalse(matchesMailSource("provider-id", "<original>", "provider-id", "<another>"))
        assertTrue(matchesMailSource("", "<original>", "provider-id", "<original>"))
    }
}
