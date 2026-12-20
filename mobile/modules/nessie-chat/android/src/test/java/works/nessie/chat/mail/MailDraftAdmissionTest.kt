package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MailDraftAdmissionTest {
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
