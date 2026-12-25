package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** The immutable send receipt is written before the network call. A timeout or
 * process restart therefore cannot turn a delivery check into a second send. */
internal class InboxDelivery(private val store: ClientDraftStore, saved: JSONObject) {
    var message by mutableStateOf(saved.text("message"))
    var request by mutableStateOf(saved.optJSONObject("request"))
        private set
    var outbox by mutableStateOf(saved.optBoolean("outbox"))
    var files by mutableStateOf(saved.rows("files"))
    var status by mutableStateOf("")
    var editRequired by mutableStateOf(false)
    val recoveredBody get() = request?.let {
        it.obj("translationSource").text("body").ifEmpty { it.text("body") }.ifEmpty { it.obj("message").text("body") }
    }.orEmpty()

    suspend fun stage(body: JSONObject, toOutbox: Boolean, attachments: List<JSONObject>, messageId: String = "") {
        check(UUID.fromString(body.getString("idempotencyKey")).toString().equals(body.text("idempotencyKey"), true))
        val snapshot = JSONObject().put("request", body).put("outbox", toOutbox)
            .put("files", JSONArray(attachments)).put("message", messageId)
        store.save(snapshot)
        request = body
        message = messageId
        files = attachments
        outbox = toOutbox
    }

    suspend fun settle(state: String) {
        store.clear()
        request = null
        outbox = false
        files = emptyList()
        message = ""
        editRequired = state == "failed"
        status = if (state.isEmpty()) "" else "reader.delivery.$state"
    }
}

internal fun PageFailure.definiteDeliveryFailure(): Boolean {
    val http = code.removePrefix("HTTP_").toIntOrNull() ?: return false
    return http in 400..499 && http !in setOf(408, 429) &&
        detail?.text("code") !in setOf("DELIVERY_UNKNOWN", "SEND_KEY_REUSED")
}

internal fun replyFailure(code: String): String = "reader." + when (code) {
    "EMAIL_THREADING_UNAVAILABLE" -> "threadingUnavailable"
    "REPLY_WINDOW_CLOSED" -> "windowClosed"
    "MESSAGE_TOO_LONG" -> "tooLong"
    "CHANNEL_NEEDS_RECONNECTING" -> "needsReconnecting"
    "RECIPIENT_UNAVAILABLE" -> "recipientUnavailable"
    "REPLY_UNAVAILABLE" -> "replyUnavailable"
    "SEND_KEY_REUSED" -> "replyChanged"
    "ATTACHMENTS_UNAVAILABLE" -> "filesUnavailable"
    "ATTACHMENTS_TOO_LARGE" -> "filesTooLarge"
    "ATTACHMENTS_UNSUPPORTED" -> "filesUnsupported"
    else -> "replyError"
}

internal fun replyMetadata(conversation: JSONObject, stream: String, anchor: String) =
    JSONObject().put("streamId", stream).put("inReplyToMessageId", anchor)
        .put("expectedRevision", conversation.getInt("revision"))
        .put("expectedSendFenceRevision", conversation.getInt("sendFenceRevision"))

/** A drafted email is sent against the conversation it was drafted for, as the server named it with the draft. */
internal fun draftMetadata(review: JSONObject) =
    JSONObject().put("streamId", review.getString("streamId"))
        .put("inReplyToMessageId", review.getString("inReplyToMessageId"))
        .put("expectedRevision", review.getInt("expectedRevision"))
        .put("expectedSendFenceRevision", review.getInt("expectedSendFenceRevision"))

internal suspend fun PageSession.translateReply(
    base: String, detail: JSONObject, anchor: String, body: String, payload: JSONObject,
) {
    payload.put("body", body)
    val translation = detail.obj("translation")
    if (!translation.optBoolean("active") || body.isBlank()) return
    var language = detail.obj("clientLanguagePolicy").replyLanguage()
    fun same(a: String, b: String) = a.substringBefore('-').equals(b.substringBefore('-'), true)
    if (language.isEmpty()) {
        val target = translation.getString("targetLanguage")
        language = post("$base/messages/${segment(anchor)}/translation",
            JSONObject().put("targetLanguage", target)).text("sourceLanguage")
        if (same(language, target)) return
    }
    if (language.isBlank() || language == "und") return
    val result = post("$base/reply-translation", JSONObject().put("body", body).put("targetLanguage", language))
    val source = result.getString("sourceLanguage")
    if (!same(source, language)) {
        payload.put("body", result.getString("body"))
        payload.put("translationSource", JSONObject().put("body", body).put("sourceLanguage", source)
            .put("targetLanguage", result.getString("targetLanguage")))
    }
}
