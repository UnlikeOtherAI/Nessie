package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

class MailMessageNoticesTest {
    @Test fun anInvitationShowsTheAnswerItAlreadyHas() {
        assertEquals(listOf("accept", "tentative", "decline", null, null),
            listOf("accepted", "tentative", "declined", "needs_action", "").map(::mailRsvpAnswer))
    }

    @Test fun writingAFailedEmailAgainNeverSendsTheServersReport() {
        val original = JSONObject().put("messageId", "<1@firm.example>").put("subject", "Offer").put("body", "Hello")
            .put("bodyFormat", "text")
        val report = JSONObject().put("originalMessageId", "1@firm.example").put("finalRecipient", "a@b.example")
        assertEquals(MailLink("a@b.example", "Offer", "Hello"), mailResend(report, listOf(original)))
        assertEquals(MailLink("a@b.example", "", ""), mailResend(report.put("originalMessageId", ""), listOf(original)))
    }

    @Test fun financeTakesPdfsAndPicturesOfAnySize() {
        val files = JSONArray(listOf(
            JSONObject().put("name", "a.pdf").put("contentType", "application/pdf").put("sizeBytes", 9_000_000),
            JSONObject().put("name", "b.webp").put("contentType", "image/webp"),
            JSONObject().put("name", "c.txt").put("contentType", "text/plain"),
        ))
        val message = JSONObject().put("id", "m").put("attachments", files)
        assertEquals(listOf("a.pdf", "b.webp"), message.mailFiles().filter { it.finance }.map { it.name })
    }

    @Test fun associatesPersonalMailboxAndAttachmentWithTheirRow() {
        assertEquals(listOf("Alex", "Only you", "Attachments"),
            mailRowContext("Alex", "personal", true, "Only you", "Attachments"))
        assertEquals(listOf("Support"), mailRowContext("Support", "team", false, "Only you", "Attachments"))
        assertEquals(listOf("Attachments"), mailRowContext("", "", true, "Only you", "Attachments"))
    }
}
