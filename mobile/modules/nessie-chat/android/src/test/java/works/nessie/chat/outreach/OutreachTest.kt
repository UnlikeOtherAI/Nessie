package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class OutreachTest {
    @Test fun sendAllKeepsTheVersionsShownBeforeARefresh() {
        fun draft(name: String) = JSONObject().put("id", name).put("revision", 3).put("status", "to_review")
            .put("canSend", true).put("canChange", true).put("channel", "sms")
            .put("message", JSONObject().put("body", "Hello"))
        val first = draft("ready")
        val rows = mutableListOf(first, draft("waiting").put("status", "with_agent"),
            draft("readonly").put("canSend", false))
        val confirmed = outboxSendAllVersions(rows)
        first.put("revision", 4)
        rows.add(draft("new"))
        assertEquals(listOf("ready" to 3), confirmed)
        assertEquals(listOf("ready" to 4, "new" to 3), outboxSendAllVersions(rows))
        val edit = OutboxEdit()
        edit.accept(first)
        edit.draft += "body" to "Unsaved"
        fun eligible() = outboxSendAllVersions(rows) { it == first.id && edit.blocksQueue }
        assertEquals(listOf("new" to 3), eligible())
        edit.draft += "body" to "Hello"
        assertEquals(listOf("ready" to 4, "new" to 3), eligible())
        assertEquals(listOf("first" to 0), outboxSendAllVersions(listOf(draft("first").put("revision", 0))))
        assertEquals(500, outboxSendAllVersions(List(501) { draft(it.toString()) }).size)
    }

    @Test fun aNewBatchGoesByEmailOrTextAndAWordingOnlyThroughAWhatsAppSender() {
        fun channel(name: String, provider: String, status: String = "active", manages: Boolean = true) =
            JSONObject().put("name", name).put("provider", provider).put("status", status).put("canManage", manages)
        val rights = OutreachRights(listOf(
            channel("mail", "email"), channel("text", "sms"),
            channel("sender", "whatsapp").put("canSubmitWhatsAppTemplate", true),
            channel("connected", "whatsapp").put("canSubmitWhatsAppTemplate", false),
            channel("paused", "email", status = "paused"), channel("theirs", "sms", manages = false),
            channel("site", "website"),
        ), admin = false)
        assertEquals(listOf("mail", "text"), rights.creators.map { it.text("name") })
        assertEquals(listOf("sender"), rights.templateSenders.map { it.text("name") })
    }

    @Test fun signatureDropsOnlyLinesWithEntirelyEmptyFields() {
        assertEquals("Studio\nAlex · \nme@example.invalid",
            resolveSignature("Studio\n{FULL_NAME} · {ROLE}\nTel: {PHONE}\n{EMAIL}",
                mapOf("FULL_NAME" to "Alex", "EMAIL" to "me@example.invalid")))
    }

    @Test fun picturesKeepTheirDescriptionAndTheAddressTheyOpen() {
        val id = "f80e33d5-ee48-40f7-8759-da97beac1130"
        val plain = OutreachMarkup.picture(id, "The [final] proof")
        val video = OutreachMarkup.picture(id, "Press tour", "https://example.org/watch?v=(1)", play = true)
        val words = OutreachMarkup.added(video, OutreachMarkup.added(plain, "Hello\n"))
        val pictures = outreachPictures(words)
        assertEquals(listOf("The [final] proof" to "", "Press tour" to "https://example.org/watch?v=(1)"),
            pictures.map { it.alt to it.href })
        assertEquals(listOf(false, true), pictures.map { it.play })
        assertEquals("Hello\n\n$plain\n\n", pictures[1].replaced(words, ""))
        // The text moved on while the picture was being edited.
        assertEquals("Hi", pictures[1].replaced("Hi", ""))
    }

    @Test fun videoPreviewRequiresAnOrdinaryWebUrl() {
        assertTrue(outreachMediaLink("https://example.org/watch?v=123"))
        for (value in listOf("file:///tmp/clip", "https://other@example.org/", "javascript:void(0)", "//example.org",
            "https://example.org/a b", "https://example.org/<a>")) assertFalse(value, outreachMediaLink(value))
    }
}
