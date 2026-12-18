package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import java.util.Date
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun ClientInboxReader(session: PageSession, id: String, client: Boolean, actions: PageActions) {
    val route = "/comms/conversations/" + segment(id)
    val base = "$CLIENT_CONVERSATIONS/${segment(id)}"
    val query = session.clientsQueryValues()
    val sender = query["sender"].orEmpty()
    val senderMode = sender.isNotEmpty() && !client
    val args = mapOf("identityId" to sender, "endpointId" to query["endpoint"])
    val path = if (senderMode) clientsQuery("$base/sender", args) else base
    val grant = LocalGrantRevision.current
    val read = readPage(path to grant, actions.version) { session.get(path) }
    val value = read.value
    val conversation = value?.obj("conversation") ?: JSONObject()
    val permissions = conversation.obj("permissions")
    var ticketAnchor by remember(base, grant) { mutableStateOf<String?>(null) }
    var earlier by remember(path, grant) { mutableStateOf<List<JSONObject>>(emptyList()) }
    var cursor by remember(path, value, grant) {
        mutableStateOf(value?.text("nextCursor").orEmpty().ifEmpty { value?.text("nextMessagesCursor").orEmpty() })
    }
    val messages = (earlier + value?.rows("messages").orEmpty()).distinctBy { it.id }
        .sortedBy { it.text("occurredAt") }
    val newestInbound = value?.rows("messages")?.lastOrNull { it.text("kind") == "inbound" }?.id.orEmpty()
    var seen by remember(base, grant) { mutableStateOf("") }
    LaunchedEffect(base, newestInbound, grant) {
        if (!client && !senderMode && newestInbound.isNotEmpty() && seen != newestInbound) {
            try {
                session.post("$base/seen", JSONObject().put("messageId", newestInbound))
                seen = newestInbound
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Read receipts are best effort and do not block the reader.
            }
        }
    }

    ClientsNativeScreen(session, conversation.text("topic").ifEmpty { session.inbox("views.label") },
        actions, read, session.inbox("tickets.retry")) {
        if (value == null) return@ClientsNativeScreen
        if (client) {
            InboxClientDetails(session, base, conversation, actions)
            return@ClientsNativeScreen
        }
        val anchor = ticketAnchor
        if (anchor != null && permissions.optBoolean("canNote")) {
            InboxTicketEditor(session, base, anchor, actions) { ticketAnchor = null }
            return@ClientsNativeScreen
        }
        if (senderMode) {
            value.rows("sources").forEach { source ->
                if (source.id.isNotBlank()) NessieListRow(source.text("topic").ifEmpty { source.text("customerLabel") },
                    onClick = {
                        session.open("/comms/conversations/" + segment(source.id))
                    })
            }
        } else {
            InboxReaderActions(session, route, base, conversation, value.obj("translation"), actions)
            InboxTicketLinks(session, base, actions)
            if (permissions.optBoolean("canNote")) PageButton(session.inbox("tickets.create")) { ticketAnchor = "" }
        }
        if (cursor.isNotEmpty()) PageButton(session.inbox("reader.earlierMessages"), actions.busy == null) {
            actions.submit("earlier", session.inbox("tickets.retry")) {
                val page = if (senderMode) session.get(clientsQuery("$base/sender", args + ("before" to cursor)))
                    else session.get(clientsQuery("$base/messages", mapOf("before" to cursor)))
                earlier = (page.rows("messages") + earlier).distinctBy { it.id }
                cursor = page.text("nextCursor").ifEmpty { page.text("before") }.takeUnless { it == cursor }.orEmpty()
            }
        }
        val annotations = if (senderMode) null else readInboxAnnotations(session, base, actions)
        val saveFile = rememberMailFileSaver(session, actions)
        messages.forEach { message ->
            InboxMessage(session, message, conversation, base, actions, permissions, value.obj("translation"), saveFile)
            if (annotations != null) InboxReaderAnnotations(session, message.id, actions, annotations)
            if (permissions.optBoolean("canNote") && !message.optBoolean("deletedByCustomer")) {
                PageButton(session.inbox("tickets.createFromMessage")) { ticketAnchor = message.id }
            }
        }
        if (senderMode) InboxSenderRequest(session, base, args, value, actions)
        else InboxReply(session, base, conversation, messages, actions)
        PageButton(session.inbox("tickets.retry")) { actions.refresh() }
    }
}

@Composable
private fun InboxReaderActions(
    session: PageSession, route: String, base: String, conversation: JSONObject, translation: JSONObject, actions: PageActions,
) {
    val permissions = conversation.obj("permissions")
    val holder = conversation.text("assignedUserId")
    val state = conversation.text("state")
    val automation = conversation.obj("automation")
    val revision = conversation.optInt("revision")
    fun write(path: String, method: String, body: JSONObject = JSONObject()) {
        actions.submit(path, session.inbox("tickets.retry")) {
            session.exchange(path, method, body.put("expectedRevision", revision))
            actions.refresh()
        }
    }
    val canAssign = permissions.optBoolean("canAssign") && conversation.text("audience") != "personal"
    if (canAssign) {
        val path = clientsQuery("/api/v1/comms/assignees", mapOf("conversationId" to conversation.id))
        val people = readPage(path, actions.version) { session.get(path) }
        val candidates = people.value?.rows("assignees").orEmpty()
        val choices = candidates.map { person ->
            person.text("label") to { write(base, "PATCH", JSONObject().put("assignedUserId", person.id)) }
        }
        InboxChoice(conversation.text("assignedUserLabel").ifEmpty { session.inbox("reader.unassigned") },
            choices + (session.inbox("reader.unassigned") to {
                write(base, "PATCH", JSONObject().put("assignedUserId", JSONObject.NULL))
            }))
    }
    if (holder.isEmpty() && permissions.optBoolean("canClaim")) {
        PageButton(session.inbox("reader.assignToMe"), actions.busy == null) { write("$base/claim", "POST") }
    }
    if (state.isNotEmpty()) PageNote(session.inbox("states.$state"))
    if (permissions.optBoolean("canUpdateState") && state !in setOf("resolved", "closed_inactivity")) {
        if (conversation.text("oldestNeedsReplyAt").isEmpty()) {
            PageButton(session.inbox("reader.resolve"), actions.busy == null) {
                write(base, "PATCH", JSONObject().put("state", "resolved"))
            }
            if (state != "waiting_on_customer") PageButton(session.inbox("states.waiting_on_customer"), actions.busy == null) {
                write(base, "PATCH", JSONObject().put("state", "waiting_on_customer"))
            }
        } else PageNote(session.inbox("reader.replyFirst"))
    }
    if (automation.optBoolean("canResume")) PageButton(session.inbox("agentLine.resume"), actions.busy == null) {
        write("$base/automation/resume", "POST")
    }
    if (automation.text("state") == "awaiting_approval" && conversation.text("provider") == "email") {
        InboxDraftApproval(session, base, actions)
    }
    val language = translation.text("targetLanguage")
    if (translation.optBoolean("available") && language.isNotEmpty()) {
        val active = translation.optBoolean("active")
        PageButton(session.inbox(if (active) "translation.showOriginalConversation" else "translation.translateConversation"),
            actions.busy == null) {
            actions.submit("translation", session.inbox("tickets.retry")) {
                session.exchange("$base/translation", "PATCH", JSONObject()
                    .put("mode", if (active) "original" else "translate").put("targetLanguage", language))
                actions.refresh()
            }
        }
    }
    PageButton(session.inbox("reader.customerDetails")) { session.open("$route/client") }
}

@Composable
private fun InboxClientDetails(session: PageSession, base: String, conversation: JSONObject, actions: PageActions) {
    val summary = conversation.obj("contact")
    val contactId = segment(summary.id)
    if (contactId.isEmpty()) {
        PageNote(session.inbox("crm.context.unknownSender"))
        return
    }
    val path = "/api/v1/comms/contacts/$contactId"
    val read = readPage(path to LocalGrantRevision.current, actions.version) { session.get(path) }
    if (read.failed) NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
    val contact = read.value?.obj("contact") ?: return
    if (contact.text("teamId") != session.route.team) return
    NessieSection(title = session.inbox("crm.context.title")) {
        PageNote(contact.text("label").ifEmpty { conversation.text("customerLabel") })
        val link = contact.obj("recordLink")
        val key = link.obj("key")
        PageButton(session.inbox("crm.context.open")) {
            session.open(if (link.text("status") == "ready") "/comms/customers/${segment(key.text("provider"))}/" +
                "${segment(session.route.team)}/${segment(key.text("recordId"))}" else "/comms/customers/$contactId")
        }
        val record = link.obj("record")
        listOf("companyLabel", "lifecycle").map(record::text).filter(String::isNotBlank).forEach { PageNote(it) }
    }
    NessieSection(title = session.inbox("crm.assignment.addresses")) {
        conversation.rows("streams").forEach { stream ->
            val identity = contact.rows("identities").firstOrNull { it.id == stream.text("identityId") }
            val address = identity?.text("senderKey")?.ifEmpty { stream.text("customerAddress") }
                ?: stream.text("customerAddress")
            val assignment = identity?.optJSONObject("assignment")
            val label = when (assignment?.text("status")) {
                "ready" -> requireNotNull(assignment).text("label")
                "restricted" -> session.inbox("crm.assignment.restricted")
                null -> session.inbox("crm.assignment.unassigned")
                else -> session.inbox("crm.assignment.unavailable")
            }
            NessieListRow(address, subtitle = label)
        }
    }
    val streams = conversation.rows("streams").filter { it.text("provider") in setOf("email", "sms") }
    if (streams.isNotEmpty() && conversation.obj("permissions").optBoolean("canUpdateState")) {
        var selected by remember(base) { mutableStateOf("") }
        val stream = streams.firstOrNull { it.id == selected } ?: streams.first()
        if (streams.size > 1) InboxChoice(session.inbox("outbox.sales.address"), streams.map { row ->
            row.text("customerAddress") to { selected = row.id }
        })
        val lifecycle = "$base/lifecycle"
        val request = clientsQuery(lifecycle, mapOf("streamId" to stream.id))
        val stage = readPage(request, actions.version) { session.get(request) }
        stage.value?.let { data ->
            if (data.text("streamId") == stream.id && data.rows("stages").isNotEmpty()) {
                val label = data.rows("stages").firstOrNull { it.text("key") == data.text("stage") }?.text("label")
                InboxChoice(label ?: session.inbox("outbox.sales.title"), data.rows("stages").map { row ->
                    row.text("label") to {
                        actions.submit("lifecycle", session.inbox("tickets.retry")) {
                            session.exchange(lifecycle, "PATCH", JSONObject().put("streamId", stream.id)
                                .put("expectedGeneration", data.optInt("generation")).put("stage", row.text("key")))
                            actions.refresh()
                        }
                    }
                })
            }
        }
    }
}

@Composable
private fun InboxMessage(
    session: PageSession, message: JSONObject, conversation: JSONObject,
    base: String, actions: PageActions, permissions: JSONObject, translation: JSONObject,
    saveFile: (String, String) -> Unit,
) {
    NessieSection {
        val sender = message.text("authorLabel").ifEmpty { message.text("senderLabel") }
        if (sender.isNotEmpty()) PageNote(sender)
        PageNote(session.copy.date(message.text("occurredAt")))
        if (message.optBoolean("deletedByCustomer")) PageNote(session.copy("Message deleted"))
        else {
            val language = translation.text("targetLanguage")
            val raw = message.text("body")
            var translated by remember(base, message.id, raw, language) { mutableStateOf("") }
            var original by remember(base, message.id, language) { mutableStateOf(false) }
            val automatic = translation.optBoolean("active") && language.isNotEmpty()
            val cached = message.obj("translation").text("body")
            val display = translated.ifEmpty { if (automatic) cached else "" }
            PageNote(if (original || display.isEmpty()) raw else display)
            if (translation.optBoolean("available") && language.isNotEmpty() && raw.isNotBlank()) {
                if (!original && display.isNotEmpty()) {
                    PageButton(session.inbox("translation.showOriginal")) { original = true }
                } else PageButton(session.inbox("translation.translateMessage"), actions.busy == null) {
                    if (display.isNotEmpty()) original = false
                    else actions.submit("translation", session.inbox("tickets.retry")) {
                        translated = session.post("$base/messages/${segment(message.id)}/translation",
                            JSONObject().put("targetLanguage", language)).text("body")
                        original = false
                    }
                }
            }
        }
        message.rows("attachments").forEach { file ->
            val name = file.text("filename").ifEmpty { session.inbox("attachments." + file.text("kind")) }
            val path = file.text("downloadUrl").ifEmpty { file.text("url").ifEmpty { file.text("downloadPath") } }
            if (path.startsWith("/api/attachments/") || path.startsWith("$base/")) {
                PageButton(name, actions.busy == null) {
                    saveFile(path, name)
                }
            } else PageNote(name)
        }
        val disposition = message.text("replyDisposition")
        if (permissions.optBoolean("canUpdateState") && message.text("kind") == "inbound" &&
            disposition in setOf("needs_reply", "no_reply_needed")) {
            val skip = disposition == "needs_reply"
            PageButton(session.inbox(if (skip) "reader.noReplyNeeded" else "timeline.needsReply"), actions.busy == null) {
                actions.submit("disposition", session.inbox("tickets.retry")) {
                    session.exchange("/api/v1/comms/messages/${segment(message.id)}/no-reply-needed",
                        if (skip) "POST" else "DELETE", JSONObject().put("expectedRevision", conversation.optInt("revision")))
                    actions.refresh()
                }
            }
        }
    }
}

@Composable
private fun InboxReply(
    session: PageSession, base: String, conversation: JSONObject, messages: List<JSONObject>, actions: PageActions,
) {
    val permissions = conversation.obj("permissions")
    val canReply = permissions.optBoolean("canReply")
    val canNote = permissions.optBoolean("canNote")
    if (!canReply && !canNote) return
    val accounts = readPage(CLIENT_ENDPOINTS, actions.version) { session.get(CLIENT_ENDPOINTS).rows("endpoints") }
    val senders = accounts.value.orEmpty().filter { it.optBoolean("canReply") }.associateBy { it.id }
    val targets = conversation.rows("streams").filter { stream ->
        val window = stream.obj("replyWindow")
        val close = parseTime(window.text("closesAt"))
        stream.text("endpointId") in senders && window.text("state") != "closed" && (close == null || close > Date())
    }
    var selected by remember(base) { mutableStateOf("") }
    var note by remember(base) { mutableStateOf(false) }
    var draft by remember(base) { mutableStateOf("") }
    var pending by remember(base) { mutableStateOf<JSONObject?>(null) }
    var status by remember(base) { mutableStateOf("") }
    val stream = targets.firstOrNull { it.id == selected } ?: targets.firstOrNull()
    val anchor = messages.lastOrNull { it.text("kind") == "inbound" && it.text("streamId") == stream?.id }
    val writingNote = pending == null && canNote && (note || stream == null || !canReply)
    if (pending == null && canNote && canReply && stream != null) {
        NessieListRow(session.inbox("reader.internalNote"), isSelected = writingNote, onClick = { note = !note })
    }
    if (pending == null && !writingNote && targets.size > 1) {
        InboxChoice(session.inbox("reader.replyAccount"), targets.map { target ->
            senders[target.text("endpointId")]?.text("label").orEmpty() to { selected = target.id }
        })
    }
    if (status.isNotEmpty()) PageNote(session.inbox("reader.delivery.$status"))
    if (writingNote || pending != null || canReply && stream != null && anchor != null) {
        NessieTextArea(draft, { draft = it }, session.inbox(if (writingNote) "reader.notePlaceholder" else "reader.replyPlaceholder"),
            enabled = pending == null && actions.busy == null)
        PageButton(session.copy("Send"), actions.busy == null && draft.isNotBlank()) {
            actions.submit("reply", session.inbox("tickets.retry")) {
                if (writingNote) session.post("$base/notes", JSONObject().put("body", draft.trim()))
                else {
                    val payload = pending ?: JSONObject().put("body", draft.trim())
                        .put("expectedRevision", conversation.optInt("revision"))
                        .put("expectedSendFenceRevision", conversation.optInt("sendFenceRevision"))
                        .put("streamId", stream?.id).put("inReplyToMessageId", anchor?.id)
                        .put("idempotencyKey", UUID.randomUUID().toString())
                    pending = payload
                    val result = try {
                        session.post("$base/replies", payload)
                    } catch (error: PageFailure) {
                        val http = error.code.removePrefix("HTTP_").toIntOrNull()
                        if (http != null && http in 400..499 && error.detail?.text("code") != "DELIVERY_UNKNOWN") {
                            pending = null
                            actions.refresh()
                        }
                        throw error
                    }
                    status = result.text("deliveryState")
                }
                draft = ""
                pending = null
                actions.refresh()
            }
        }
    }
}

@Composable
private fun InboxSenderRequest(
    session: PageSession, base: String, args: Map<String, String?>, data: JSONObject, actions: PageActions,
) {
    val targets = data.rows("replyTargets")
    if (targets.isEmpty()) return
    var choice by remember(base) { mutableStateOf("") }
    val target = targets.firstOrNull { it.text("endpointId") == choice } ?: targets.first()
    var draft by remember(base) { mutableStateOf("") }
    var selected by remember(base) { mutableStateOf<Set<String>>(emptySet()) }
    var pending by remember(base) { mutableStateOf<JSONObject?>(null) }
    if (!data.rows("messages").isEmpty() && pending == null) {
        data.rows("messages").forEach { row ->
            NessieListRow(row.text("body").take(120), isSelected = row.id in selected, onClick = {
                selected = if (row.id in selected) selected - row.id else selected + row.id
            })
        }
    }
    if (targets.size > 1 && pending == null) InboxChoice(session.inbox("reader.replyAccount"), targets.map { row ->
        row.text("label") to { choice = row.text("endpointId") }
    })
    NessieTextArea(draft, { draft = it }, session.copy("Message"), enabled = pending == null)
    PageButton(session.copy("Send"), actions.busy == null && draft.isNotBlank()) {
        actions.submit("request", session.inbox("tickets.retry")) {
            val selection = JSONObject().put("kind", if (selected.isEmpty()) "all" else "selected")
            if (selected.isNotEmpty()) selection.put("messageIds", JSONArray(selected.toList()))
            val payload = pending ?: JSONObject().put("clientMessageId", UUID.randomUUID().toString())
                .put("agentEndpointId", target.text("endpointId")).put("content", draft)
                .put("endpointId", args["endpointId"]).put("selection", selection)
            pending = payload
            session.post(clientsQuery("$base/sender/request", mapOf("identityId" to args["identityId"])), payload)
            pending = null
            draft = ""
            selected = emptySet()
            actions.refresh()
        }
    }
}
