package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class ApprovalTicketTest {
    @Test
    fun previewClosesEvenIfApprovalIsStillPending() {
        assertTrue(ticketPreviewOpen(1000L, 999L))
        assertFalse(ticketPreviewOpen(1000L, 1000L))
        assertFalse(ticketPreviewOpen(1000L, 1001L))
        assertFalse(ticketPreviewOpen(null, 999L))
    }

    @Test
    fun deliveryRemainsVisibleWithAReadableDraft() {
        assertEquals(TicketPublicationReceipt.NotCopied, ticketPublicationReceipt(true, true, false, "completed"))
        assertEquals(TicketPublicationReceipt.Posted, ticketPublicationReceipt(true, false, false, "unknown"))
        assertEquals(TicketPublicationReceipt.Unknown, ticketPublicationReceipt(false, false, true, null))
        assertEquals(TicketPublicationReceipt.Unknown, ticketPublicationReceipt(false, false, false, "unknown"))
        assertNull(ticketPublicationReceipt(false, false, false, "approved"))
    }

    @Test
    fun malformedOrIncompletePreviewNeverEnablesApproval() {
        assertFalse(ticketPreviewReviewed(null, setOf("first", "second")))
        assertFalse(ticketPreviewReviewed(listOf("first", "second"), setOf("first", "other")))
        assertTrue(ticketPreviewReviewed(listOf("first", "second"), setOf("first", "second")))
        assertTrue(ticketPreviewReviewed(emptyList(), emptySet()))
    }

    @Test
    fun previewMustBelongToThisApprovalAndFile() {
        val path = "/api/v1/workflows/approvals/A/ticket-comment/files/b"
        assertTrue(ticketFileMatches("a", "B", "image/png", path))
        assertFalse(ticketFileMatches("c", "b", "image/png", path))
        assertFalse(ticketFileMatches("a", "c", "image/png", path))
        assertFalse(ticketFileMatches("a", "b", "text/html", path))
        assertFalse(ticketFileMatches("a", "b", "image/png", "$path?other"))
    }

    @Test
    fun namesInlineScreenshotsAndShowsExternalAddressesWithoutLoadingThem() {
        val body = "Review ![proof](/file) and ![alt](https://example.com/a) and ![](/other)"
        assertEquals("Review file:proof.png and link:alt https://example.com/a and link:/other",
            ticketCommentText(body, mapOf("/file" to "proof.png")) { label, attached ->
                (if (attached) "file:" else "link:") + label
            })
    }
}
