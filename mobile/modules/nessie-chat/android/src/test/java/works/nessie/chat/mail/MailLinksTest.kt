package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class MailLinksTest {
    @Test fun readsOnlyVisibleRecipientsAndDraftFields() {
        assertEquals(MailLink("alex+proof@studio.invalid", "Test + draft", "Hi\nAlex"),
            mailLink("mailto:alex+proof@studio.invalid?Subject=Test%20+%20draft&bcc=other@studio.invalid&body=Hi%0AAlex"))
        assertNull(mailLink("mailto:person@example.invalid%0D%0ABcc:other@example.invalid"))
        assertNull(mailLink("mailto:person@example.invalid?subject=Hello%0D%0ABcc:other@example.invalid"))
        assertNull(mailLink("mailto://other.invalid/hello"))
        assertNull(mailLink("javascript:alert(1)"))
    }

    @Test fun collapsesHistoryOnlyAfterTheNewMessage() {
        assertEquals("Ready" to "> Original", splitQuotedMail("Ready\r\n\r\n> Original"))
        assertEquals("> Only quote" to null, splitQuotedMail("> Only quote"))
        assertEquals("A > B" to null, splitQuotedMail("A > B"))
    }
}
