package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.Date
import java.util.UUID
import works.nessie.ui.*

internal class InboxReplyState {
    var selected by mutableStateOf("")
    var note by mutableStateOf(false)
    var holding by mutableStateOf(false)

    fun awaitEndpoints(read: Read<*>, canReply: Boolean) = read.value == null && !read.denied &&
        (read.loading || (holding && !note && canReply))

    fun writingNote(canNote: Boolean, canRespond: Boolean, pending: Boolean) =
        !pending && canNote && (note || !canRespond)
}

@Composable
internal fun InboxReply(
    session: PageSession, base: String, detail: JSONObject, messages: List<JSONObject>, actions: PageActions,
    editor: InboxReplyState,
) {
    val holding = inboxEditor(session, base, detail, messages, actions, editor)
    // A null result means we are still restoring the editor. Keep the last
    // confirmed state until the active lane and its draft are known.
    SideEffect { if (holding != null) editor.holding = holding }
}

@Composable
private fun inboxEditor(
    session: PageSession, base: String, detail: JSONObject, messages: List<JSONObject>, actions: PageActions,
    editor: InboxReplyState,
): Boolean? {
    val conversation = detail.obj("conversation")
    val permissions = conversation.obj("permissions")
    val canReply = permissions.optBoolean("canReply")
    val canNote = permissions.optBoolean("canNote")
    if (!canReply && !canNote) return false
    val store = rememberClientDraftStore(session, "reply/$base")
    val recovery = readPage(store, 0) { store.read() }
    if (recovery.failed) {
        NessieErrorState(session.inbox("reader.deliveryUnknown"))
        return null
    }
    val record = recovery.value ?: return null
    val delivery = remember(store) { InboxDelivery(store, record) }
    val pending = delivery.request
    val accounts = readPageWithPolicy(CLIENT_ENDPOINTS, actions.version, clearOnAccessLoss = true) {
        session.get(CLIENT_ENDPOINTS).rows("endpoints")
    }
    val senders = accounts.value.orEmpty().filter { it.optBoolean("canReply") }.associateBy { it.id }
    val streams = conversation.rows("streams")
    fun latest(id: String) = messages.lastOrNull { it.text("kind") == "inbound" && it.text("streamId") == id }
    val targets = streams.filter { stream ->
        val window = stream.obj("replyWindow")
        val close = parseTime(window.text("closesAt"))
        canReply && stream.text("endpointId") in senders && window.text("state") != "closed" && (close == null || close > Date())
    }.sortedByDescending { latest(it.id)?.text("occurredAt") }
    if (accounts.failed) NessieErrorState(session.inbox("reader.replyUnavailable"), onRetry = actions::refresh)
    if (editor.awaitEndpoints(accounts, canReply)) return null
    val stream = if (pending != null) streams.firstOrNull { it.id == pending.text("streamId") }
        else targets.firstOrNull { it.id == editor.selected } ?: targets.firstOrNull()
    val writingNote = editor.writingNote(canNote, canReply && stream != null, pending != null)
    SideEffect {
        // Automatic note mode ends when a reply stream becomes available again.
        if (!writingNote && stream != null) editor.selected = stream.id
    }
    val editable = pending == null && actions.busy == null
    if (targets.isEmpty() && canReply && streams.any { it.obj("replyWindow").text("state") == "closed" })
        PageNote(session.inbox("reader.windowClosed"))
    if (editable && canNote && canReply && stream != null) {
        NessieSwitchRow(session.inbox("reader.internalNote"), writingNote, { editor.note = it })
    }
    if (editable && !writingNote && targets.size > 1) {
        InboxChoice(session.inbox("reader.replyAccount"), targets.map { target ->
            senders[target.text("endpointId")]?.text("label").orEmpty() to { editor.selected = target.id }
        })
    }
    if (!writingNote && (stream == null || !canReply || stream.text("endpointId") !in senders)) {
        if (pending != null) PageNote(session.inbox("reader.deliveryUnknown"))
        return if (accounts.failed && !accounts.denied) null else false
    }
    val target = stream ?: JSONObject()
    val anchor = latest(target.id)?.id.orEmpty()
    if (!writingNote && pending == null && anchor.isEmpty()) return false
    val lane = if (writingNote) "note" else "reply/" + target.id
    // Keep a single hold across lane changes, including the incoming draft read.
    return key(base, lane) {
        ReplyEditor(session, base, detail, target, senders[target.text("endpointId")], anchor, writingNote, messages, delivery, actions)
    }
}

@Composable
private fun ReplyEditor(
    session: PageSession, base: String, detail: JSONObject, stream: JSONObject, endpoint: JSONObject?,
    anchor: String, note: Boolean,
    messages: List<JSONObject>, delivery: InboxDelivery, actions: PageActions,
): Boolean? {
    val pending = delivery.request
    val provider = stream.text("provider")
    val conversation = detail.obj("conversation")
    val target = if (note) "note" else stream.id
    val store = rememberClientDraftStore(session, "writing/$base/$target")
    val saved = readPage(store, 0) { store.read() }
    if (saved.failed) { NessieErrorState(session.inbox("reader.replyError")); return null }
    val initial = saved.value ?: return true
    var draft by remember { mutableStateOf(if (pending != null) delivery.recoveredBody else initial.text("body")) }
    var noteKey by remember { mutableStateOf(initial.text("idempotencyKey").ifBlank { null }) }
    var files by remember { mutableStateOf(if (pending != null) delivery.files else initial.rows("files")) }
    var fields by remember { mutableStateOf(replyFields(initial.text("template"))) }
    var prepared by remember { mutableStateOf(initial.optJSONObject("review")) }
    var sheet by remember { mutableStateOf("") }
    var creditRefused by remember { mutableStateOf<Boolean?>(null) }
    var localError by remember { mutableStateOf("") }
    val busy = actions.busy != null
    val editable = pending == null && !busy
    // Enqueue before navigation can dispose this composition, even when switching
    // between a private note and a reply. The ordered store also serializes send cleanup.
    fun persistEdit() {
        if (pending == null) store.enqueueEdit(JSONObject().put("body", draft).put("files", JSONArray(files))
            .putOpt("review", prepared).put("template", fields.joinToString(" ") { "{{$it}}" }))
    }
    val pick = rememberMailFilePicker(session, actions) { file ->
        if (files.size < 10) {
            files = files + file
            persistEdit()
        }
    }
    fun update(text: String) {
        if (text != draft) noteKey = null
        draft = text
        persistEdit()
        creditRefused = null
        delivery.editRequired = false
        delivery.status = ""
        localError = ""
    }
    fun insert(text: String) = update(listOf(draft, text).filter(String::isNotBlank).joinToString(" "))

    val window = stream.obj("replyWindow")
    val typing = editable && !note && draft.isNotEmpty() && provider in setOf("facebook", "instagram") &&
        window.text("state") == "open" && !window.optBoolean("extended")
    LaunchedEffect(typing, stream.id) {
        if (!typing) return@LaunchedEffect
        val signal = JSONObject().put("streamId", stream.id)
        try {
            while (session.active()) {
                session.post("$base/typing", signal.put("typing", true))
                delay(15000)
            }
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { /* Typing is optional. */ }
        finally {
            if (session.active()) withContext(NonCancellable) { runCatching { session.post("$base/typing", signal.put("typing", false)) } }
        }
    }

    suspend fun sent(state: String) {
        if (state == "sent") {
            store.clear()
            draft = ""; files = emptyList(); fields = emptySet(); prepared = null
        }
        delivery.settle(state)
    }
    LaunchedEffect(messages, delivery.message, busy) {
        if (!busy && delivery.message.isNotEmpty()) {
            val state = messages.firstOrNull { it.id == delivery.message }?.text("deliveryState")
            if (state == "sent" || state == "failed") {
                try { sent(state) }
                catch (cancelled: CancellationException) { throw cancelled }
                catch (_: Exception) { localError = session.inbox("reader.deliveryUnknown") }
            }
        }
    }
    val media = EmailMediaReview(session, if (provider == "email" && !note && pending == null) draft.trim() else "")
    fun send(outbox: Boolean) {
        val body = draft.trim()
        val missing = fields.intersect(replyFields(body))
        if (missing.isNotEmpty() && pending == null) {
            localError = session.inbox("composer.templateFields", "fields" to missing.sorted().joinToString(", "))
            return
        }
        localError = ""
        actions.submit("reply", session.inbox("reader.replyError")) {
            if (note) {
                // Checkpoint the identity before sending, including for a process restart.
                val requestId = noteKey ?: UUID.randomUUID().toString().also { noteKey = it }
                store.save(JSONObject().put("body", draft).put("idempotencyKey", requestId))
                val result = session.post("$base/notes", JSONObject().put("body", body).put("idempotencyKey", requestId))
                check(result.id.isNotBlank())
                store.clear()
                noteKey = null
                draft = ""
                actions.refresh()
                return@submit
            }
            val existing = delivery.request
            val review = prepared
            val attachTo = if (outbox) stream.getString("outboxReplyAnchorId") else review?.text("inReplyToMessageId") ?: anchor
            val payload = existing ?: replyMetadata(review ?: conversation, stream.id, attachTo)
                .put("idempotencyKey", UUID.randomUUID().toString())
            if (existing == null) {
                if (outbox) payload.put("message", JSONObject().put("body", body))
                else {
                    if (review == null) session.translateReply(base, detail, anchor, body, payload)
                    else payload.put("composeMode", "draft").put("body", body)
                    payload.put("attachmentIds", JSONArray(files.map { it.getString("id") }))
                    val text = payload.getString("body")
                    if (provider == "email") media.validate(text)
                    val limit = stream.optJSONObject("replyLimit")
                    if (limit != null) {
                        val size = if (limit.text("unit") == "utf8_bytes") text.toByteArray().size
                            else text.codePointCount(0, text.length)
                        if (size > limit.getInt("max")) {
                            localError = session.inbox("reader.tooLong")
                            return@submit
                        }
                    }
                }
                delivery.stage(payload, outbox, files)
            }
            try {
                if (delivery.outbox) {
                    val result = session.post("$base/outbox-drafts", payload)
                    val id = segment(result.getString("id"))
                    sent("sent")
                    session.open("/comms/outbox/$id?view=to_review")
                } else {
                    val result = session.post("$base/replies", payload)
                    val state = result.text("deliveryState")
                    if (state == "sent" || state == "failed") sent(state)
                    else delivery.stage(payload, false, files, result.text("messageId"))
                }
            } catch (error: PageFailure) {
                val code = error.detail?.text("code").orEmpty()
                val credit = if (provider == "sms" && !outbox && existing == null) smsRefusal(code) else null
                if (delivery.message.isEmpty() && (credit != null || error.definiteDeliveryFailure())) {
                    delivery.settle("")
                    creditRefused = credit
                    delivery.status = if (credit == null) replyFailure(code) else ""
                    delivery.editRequired = error.code == "HTTP_422"
                }
            }
            actions.refresh()
        }
    }

    if (prepared != null) NessieListRow(prepared!!.text("subject"), subtitle = prepared!!.text("mailboxAddress"))
    NessieTextArea(draft, ::update, session.inbox(if (note) "reader.notePlaceholder" else "reader.replyPlaceholder"),
        enabled = editable)
    files.forEach { file ->
        NessieAttachmentPill(file.text("filename").ifBlank { file.text("name") },
            onRemove = if (editable) ({ files = files - file; persistEdit(); delivery.editRequired = false }) else null)
    }
    if (!note && provider == "sms") {
        PageNote(session.smsEstimate(draft))
        creditRefused?.let { InboxFunding(session, it) }
    }
    if (!note && editable) {
        if (provider == "email") {
            OutreachEmailMedia(session, actions, ::insert)
            if (endpoint != null) OutreachSignature(session, endpoint)
        }
        if (provider == "email" && anchor.isNotEmpty()) {
            PageButton(session.inbox(if (prepared == null) "composer.draftWithAi" else "tickets.draftAgain")) {
                actions.submit("email", session.inbox("reader.replyError")) {
                    val review = session.post("$base/email-draft",
                        replyMetadata(conversation, stream.id, anchor).put("body", draft))
                    check(review.getString("streamId") == stream.id)
                    prepared = review
                    update(review.getString("body"))
                }
            }
        }
        if (provider in setOf("email", "sms", "whatsapp"))
            PageButton(session.inbox("templates.composer.insert")) { sheet = "template" }
        PageButton(session.inbox("composer.savedReplies")) { sheet = "saved" }
        if (provider in setOf("email", "facebook")) PageButton(session.inbox("composer.attachFiles"), files.size < 10, pick)
        if (stream.text("outboxReplyAnchorId").isNotBlank() && files.isEmpty() && prepared == null)
            PageButton(session.inbox("outbox.followup.prepare"), draft.isNotBlank()) { send(true) }
    }
    when (sheet) {
        "template" -> InboxTemplatePicker(session, provider, detail.obj("clientLanguagePolicy"),
            stream.text("customerDisplayName"), { sheet = "" }) { fields += replyFields(it); insert(it) }
        "saved" -> InboxSavedPicker(session, draft, { sheet = "" }, ::insert)
    }
    if (pending != null && !busy) PageNote(session.inbox(if (delivery.outbox) "outbox.followup.unknown" else "reader.deliveryUnknown"))
    else if (delivery.status.isNotEmpty()) PageNote(session.inbox(delivery.status))
    if (store.editFailed) NessieErrorState(session.inbox("reader.replyError"), layout = NessieStateLayout.Inline)
    if (localError.isNotEmpty()) NessieErrorState(localError, layout = NessieStateLayout.Inline)
    val button = when {
        delivery.outbox -> "outbox.followup.retry"
        pending != null -> "reader.checkDelivery"
        note -> "reader.addNote"
        else -> "composer.send"
    }
    PageButton(session.inbox(button), !busy && media.allowed && !delivery.editRequired &&
        (pending != null || draft.isNotBlank() || files.isNotEmpty())) { send(false) }
    return draft.isNotEmpty() || files.isNotEmpty() || prepared != null || busy || pending != null
}
