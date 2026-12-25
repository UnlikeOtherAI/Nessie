package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class NewsletterPeopleTest {
    @Test fun translatesOnlyKnownFailuresAndPreservesProviderReplies() {
        assertEquals("recipients.failures.addressInvalid", newsletterFailureKey("NEWSLETTER_ADDRESS_INVALID"))
        assertEquals("recipients.failures.connectionLost", newsletterFailureKey("NEWSLETTER_CONNECTION_LOST"))
        assertEquals("recipients.failures.outcomeUnknown", newsletterFailureKey("NEWSLETTER_OUTCOME_UNKNOWN"))
        assertNull(newsletterFailureKey("550 5.1.1 No such user"))
    }
}
