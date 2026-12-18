package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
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
    var ticketAnchor by remember(base) { mutableStateOf<String?>(null) }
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
        if (senderMode) {
            for (activity in value.rows("activities")) key(activity.text("threadId")) {
                InboxSenderActivity(session, activity, actions)
            }
            InboxSenderRequest(session, base, args, value, messages, actions)
        } else InboxReply(session, base, value, messages, actions)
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
    if (state.isNotEmpty()) PageNote(session.inbox(if (state == "open") "filters.open" else "states.$state"))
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
    if (read.value?.text("status") == "ready") {
        ContactDetails(session, actions, contact, linked = contact.optJSONObject("recordLink") != null, inbox = true)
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
        if (message.text("deliveryState") == "failed") {
            val provider = conversation.rows("streams").firstOrNull { it.id == message.text("streamId") }
                ?.text("provider") ?: conversation.text("provider")
            val failure = message.text("deliveryErrorCode")
            val credit = if (provider == "sms") smsRefusal(failure) else null
            if (credit != null) InboxFunding(session, credit)
            else if (failure in setOf("NEEDS_REAUTHORIZATION", "WINDOW_CLOSED", "RECIPIENT_UNAVAILABLE",
                    "RATE_LIMITED", "PROVIDER_REJECTED") && provider.isNotBlank()) {
                PageNote(session.inbox("messages.deliveryError.$failure", "provider" to session.inbox("providers.$provider")))
            } else PageNote(session.inbox("reader.delivery.failed"))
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
private fun InboxSenderRequest(
    session: PageSession, base: String, args: Map<String, String?>, data: JSONObject,
    messages: List<JSONObject>, actions: PageActions,
) {
    val lane = clientsQuery("$base/sender", args)
    val store = rememberClientDraftStore(session, "sender/$lane")
    val receipt = readPage(store, actions.version) { store.read() }
    if (receipt.failed) {
        NessieErrorState(session.inbox("reader.deliveryUnknown"), onRetry = actions::refresh)
        return
    }
    val saved = receipt.value ?: return
    val initial = saved.optJSONObject("request")
    var pending by remember(store) { mutableStateOf(initial) }
    val targets = data.rows("replyTargets")
    if (targets.isEmpty() && pending == null) { PageNote(session.inbox("sender.noAgent")); return }
    var choice by remember(store) { mutableStateOf(initial?.text("agentEndpointId").orEmpty()) }
    val target = targets.firstOrNull { it.text("endpointId") == choice } ?: targets.firstOrNull()
    var draft by remember(store) { mutableStateOf(initial?.text("content").orEmpty()) }
    var selected by remember(store) {
        val ids = initial?.obj("selection")?.optJSONArray("messageIds") ?: JSONArray()
        mutableStateOf((0 until ids.length()).map(ids::getString).toSet())
    }
    val editable = pending == null && actions.busy == null
    if (editable) {
        messages.forEach { row ->
            if (!row.optBoolean("deletedByCustomer")) {
                val checked = row.id in selected
                NessieListRow(row.text("body").take(120), isSelected = checked, onClick = {
                    if (checked) selected = selected - row.id else if (selected.size < 200) selected = selected + row.id
                })
            }
        }
        if (targets.size > 1) InboxChoice(target?.text("label").orEmpty(), targets.map { row ->
            row.text("label") to { choice = row.text("endpointId") }
        })
    }
    if (pending == null && target != null) {
        PageNote(session.inbox("sender.askAgent", "agent" to target.obj("agent").text("name")))
        PageNote(session.inbox(if (selected.isEmpty()) "sender.all" else "sender.selected",
            "count" to if (selected.isEmpty()) data.optInt("emailCount") else selected.size))
    }
    val unavailable = selected.any { id -> messages.none { it.id == id && !it.optBoolean("deletedByCustomer") } }
    if (editable && unavailable) PageButton(session.inbox("sender.all", "count" to data.optInt("emailCount"))) {
        selected = emptySet()
    }
    NessieTextArea(draft, { draft = it }, session.inbox("sender.instructions"), enabled = editable)
    if (pending != null && actions.busy == null) PageNote(session.inbox("reader.deliveryUnknown"))
    PageButton(session.inbox(if (pending == null) "sender.prepare" else "sender.retry"),
        actions.busy == null && draft.isNotBlank() && (pending != null || !unavailable)) {
        actions.submit("request", session.inbox("tickets.retry")) {
            val selection = JSONObject().put("kind", if (selected.isEmpty()) "all" else "selected")
            if (selected.isNotEmpty()) selection.put("messageIds", JSONArray(selected.toList()))
            val payload = pending ?: JSONObject().put("clientMessageId", UUID.randomUUID().toString())
                .put("agentEndpointId", requireNotNull(target).getString("endpointId")).put("content", draft)
                .put("endpointId", args["endpointId"]).put("selection", selection)
            store.save(JSONObject().put("request", payload))
            pending = payload
            try {
                session.post(clientsQuery("$base/sender/request", mapOf("identityId" to args["identityId"])), payload)
            } catch (error: PageFailure) {
                if (error.definiteDeliveryFailure()) {
                    store.clear()
                    pending = null
                }
                throw error
            }
            store.clear()
            pending = null
            draft = ""
            selected = emptySet()
            actions.refresh()
        }
    }
}

@Composable
private fun InboxSenderActivity(session: PageSession, activity: JSONObject, actions: PageActions) {
    val thread = segment(activity.text("threadId"))
    val channel = segment(activity.text("channelId"))
    if (thread.isBlank() || channel.isBlank()) return
    var before by remember(thread, LocalGrantRevision.current, actions.version) { mutableStateOf("") }
    var later by remember(thread, LocalGrantRevision.current, actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    val read = readPage(Triple(channel, thread, LocalGrantRevision.current to before), actions.version) {
        session.ticketAccess(activity.getString("channelId"), activity.getString("threadId"))
        session.page(clientsQuery("/api/v1/messaging/threads/$thread/messages", mapOf("before" to before.ifEmpty { null })))
    }
    if (read.failed) NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
    else read.value?.let { page ->
        val rows = (page.rows("data") + later).distinctBy { it.id }
            .filter { it.text("role") != "system" }.sortedBy { it.text("createdAt") }
        val cursor = page.obj("meta").text("nextCursor")
        if (cursor.isNotEmpty() && cursor != before) PageButton(session.inbox("reader.earlierMessages")) {
            later = rows
            before = cursor
        }
        rows.forEach { message -> key(message.id) { ReadOnlyMessage(session, message) } }
    }
    PageButton(session.inbox("agentLine.activity")) { session.open("/channels/$channel/threads/$thread") }
}
