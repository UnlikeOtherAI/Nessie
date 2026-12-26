package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class ApprovalSendLineTest {
    @Test
    fun anAnsweredSendStopsSayingWhoWillReceiveIt() {
        assertNull(answeredSendLine("mailbox_send", "pending"))
        assertEquals("Approved to be sent.", answeredSendLine("mailbox_send", "approved"))
        for (status in listOf("rejected", "expired", "cancelled")) {
            assertEquals("Not sent.", answeredSendLine("gmail_draft_send", status))
        }
        assertNull(answeredSendLine("calendar_event_create", "approved"))
    }
}
