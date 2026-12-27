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

    @Test
    fun anAnsweredRequestSaysWhoAnsweredItAndWhen() {
        val at = "2026-12-24T09:00:00Z"
        assertEquals("Approved by %1\$@ · %2\$@", approvalDecisionFormat("approved", "u1", at))
        assertEquals("Rejected by %1\$@ · %2\$@", approvalDecisionFormat("rejected", "u1", at))
        assertNull(approvalDecisionFormat("expired", "u1", at))
        assertNull(approvalDecisionFormat("pending", "u1", at))
        assertNull(approvalDecisionFormat("approved", "", at))
        assertNull(approvalDecisionFormat("approved", "u1", ""))
    }
}
