package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class MailMessageNoticesTest {
    @Test fun mapsProviderRsvpStatusesToLocalizedLabels() {
        assertEquals(listOf("Accepted", "Tentative", "Declined", "Needs response", "Needs response"),
            listOf("accepted", "tentative", "declined", "needs_action", "").map(::mailRsvpStatus))
    }

    @Test fun associatesPersonalMailboxAndAttachmentWithTheirRow() {
        assertEquals(listOf("Alex", "Only you", "Attachments"),
            mailRowContext("Alex", "personal", true, "Only you", "Attachments"))
        assertEquals(listOf("Support"), mailRowContext("Support", "team", false, "Only you", "Attachments"))
        assertEquals(listOf("Attachments"), mailRowContext("", "", true, "Only you", "Attachments"))
    }
}
