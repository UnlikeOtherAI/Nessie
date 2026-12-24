package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ClientInboxReader(session: PageSession, id: String, client: Boolean, actions: PageActions) {
    val assignment = remember(session.route.owner, session.route.team, id) { AssignmentRecovery() }
    val visibility = if (client) visibleReadKey() ?: return else Unit
    val route = "/comms/conversations/" + segment(id)
    val base = "$CLIENT_CONVERSATIONS/${segment(id)}"
    val query = session.clientsQueryValues()
    val sender = query["sender"].orEmpty()
    val senderMode = sender.isNotEmpty() && !client
    val args = mapOf("identityId" to sender, "endpointId" to query["endpoint"])
    val path = if (senderMode) clientsQuery("$base/sender", args) else base
    val grant = LocalGrantRevision.current
    var invalidation by remember(path) { mutableIntStateOf(0) }
    var activity by remember(path) { mutableIntStateOf(0) }
    val read = readPageWithPolicy(listOf(path, grant, invalidation, visibility), actions.version + activity, clearOnAccessLoss = true) {
        session.get(path)
    }
    if (!client && !read.accessLost) InboxLive(session, path, 10_000L, read.loading || actions.busy != null) { activity++ }
    // An expired grant temporarily removes the authorized reader. Only a
    // definitive refusal, a new owner or an idle editor releases its hold.
    val editor = remember(session.route.owner, path, read.denied) { InboxReplyState() }
    HoldLaunchPush(session, editor.holding)
    val value = read.value
    val conversation = value?.obj("conversation") ?: JSONObject()
    val permissions = conversation.obj("permissions")
    var ticketAnchor by remember(path, value == null) { mutableStateOf<String?>(null) }
    var earlier by remember(path, grant, value == null) { mutableStateOf<List<JSONObject>>(emptyList()) }
    var earlierCursors by remember(path, grant, value == null) { mutableStateOf<List<String>>(emptyList()) }
    var olderCursor by remember(path, grant, value == null) { mutableStateOf<String?>(null) }
    LaunchedEffect(path, grant, actions.version, activity) {
        if (earlierCursors.isEmpty() || client) return@LaunchedEffect
        val refreshedById = LinkedHashMap<String, JSONObject>()
        for (pageCursor in earlierCursors) {
            val page = runCatching {
                kotlinx.coroutines.withContext(PageReadMode(forceNetwork = true)) {
                    if (senderMode) session.get(clientsQuery("$base/sender", args + ("before" to pageCursor)))
                    else session.get(clientsQuery("$base/messages", mapOf("before" to pageCursor)))
                }
            }.getOrNull() ?: continue
            page.rows("messages").forEach { msg -> if (msg.id.isNotEmpty()) refreshedById[msg.id] = msg }
        }
        if (refreshedById.isNotEmpty()) {
            earlier = earlier.map { refreshedById[it.id] ?: it }
        }
    }
    val cursor = olderCursor ?: value?.text("nextCursor").orEmpty().ifEmpty { value?.text("nextMessagesCursor").orEmpty() }
    val messages = (earlier + value?.rows("messages").orEmpty()).associateBy { it.id }.values
        .sortedBy { it.text("occurredAt") }
    val newestInbound = value?.rows("messages")?.lastOrNull { it.text("kind") == "inbound" }?.id.orEmpty()
    var seen by remember(base, grant) { mutableStateOf("") }
    val reading = pageCanAcknowledge() && ticketAnchor == null
    LaunchedEffect(base, newestInbound, grant, reading) {
        if (reading && !client && !senderMode && newestInbound.isNotEmpty() && seen != newestInbound) {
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

    val name = conversation.text("customerLabel")
    val subject = conversation.text("topic")
    val customerDetails = NessieBarAction(NessieIconName.Person, session.inbox("reader.customerDetails")) {
        session.open("$route/client")
    }
    ClientsNativeScreen(session, name.ifBlank { subject }.ifBlank { session.inbox("views.label") },
        actions, read, session.copy(if (read.accessLost) "inbox.unavailable" else "inbox.readFailed"),
        barActions = if (!senderMode && !client && ticketAnchor == null && value != null) listOf(customerDetails) else emptyList(),
        subtitle = subject.takeIf { it.isNotBlank() && name.isNotBlank() && it != name }) {
        if (value == null) return@ClientsNativeScreen
        if (client) {
            key(visibility) { InboxClientDetails(session, base, conversation, actions, assignment) }
            return@ClientsNativeScreen
        }
        val anchor = ticketAnchor
        if (anchor != null && permissions.optBoolean("canNote")) {
            InboxTicketEditor(session, base, anchor, actions) { ticketAnchor = null }
            return@ClientsNativeScreen
        }
        if (!senderMode) {
            InboxReaderActions(session, base, conversation, value.obj("translation"), actions,
                invalidate = { invalidation++ }) { ticketAnchor = "" }
            InboxTicketLinks(session, base, actions, liveVersion = activity)
        }
        if (cursor.isNotEmpty()) PageButton(session.inbox("reader.earlierMessages"), actions.busy == null) {
            actions.submitRecovering("earlier", { error ->
                if (error.accessLost) invalidation++
                session.inbox("tickets.retry")
            }) {
                val page = if (senderMode) session.get(clientsQuery("$base/sender", args + ("before" to cursor)))
                    else session.get(clientsQuery("$base/messages", mapOf("before" to cursor)))
                if (cursor.isNotEmpty() && cursor !in earlierCursors) earlierCursors = earlierCursors + cursor
                earlier = (page.rows("messages") + earlier).distinctBy { it.id }
                olderCursor = page.text("nextCursor").ifEmpty { page.text("before") }.takeUnless { it == cursor }.orEmpty()
            }
        }
        val saveFile = rememberMailFileSaver(session, actions)
        if (senderMode) {
            InboxSenderRequest(session, base, args, value, messages, actions, saveFile)
            return@ClientsNativeScreen
        }
        val annotations = readInboxAnnotations(session, base, actions, liveVersion = activity)
        messages.forEach { message ->
            key(message.id) {
                InboxMessage(session, message, conversation, base, actions, permissions, value.obj("translation"), saveFile,
                    createTicket = if (permissions.optBoolean("canNote")) ({ ticketAnchor = message.id }) else null)
                InboxReaderAnnotations(session, message.id, actions, annotations)
            }
        }
        InboxReply(session, base, value, messages, actions, editor)
        NessieLink(session.copy("Refresh"), onClick = actions::refresh)
    }
}

@Composable
private fun InboxReaderActions(
    session: PageSession, base: String, conversation: JSONObject, translation: JSONObject, actions: PageActions,
    invalidate: () -> Unit, createTicket: () -> Unit,
) {
    val permissions = conversation.obj("permissions")
    val holder = conversation.text("assignedUserId")
    val state = conversation.text("state")
    val automation = conversation.obj("automation")
    val revision = conversation.optInt("revision")
    fun write(path: String, method: String, body: JSONObject = JSONObject()) {
        actions.submitRecovering(path, { error ->
            if (error.accessLost) invalidate() else actions.refresh()
            if (error is PageFailure && error.code == "HTTP_409") session.inbox("agentLine.changed")
            else session.inbox("tickets.retry")
        }) {
            session.exchange(path, method, body.put("expectedRevision", revision))
            actions.refresh()
        }
    }
    val canAssign = permissions.optBoolean("canAssign") && conversation.text("audience") != "personal"
    if (canAssign) {
        val path = clientsQuery("/api/v1/comms/assignees", mapOf("conversationId" to conversation.id))
        val people = readPage(path, actions.version) { session.get(path) }
        val candidates = people.value?.rows("assignees").orEmpty()
        if (people.failed) NessieErrorState(session.inbox("tickets.retry"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
        val assignee = conversation.text("assignedUserLabel").ifEmpty { session.inbox("reader.unassigned") }
        val peopleActions = candidates.map { person ->
            NessieMenuItem(person.text("label"), isSelected = person.id == holder, enabled = actions.busy == null) {
                write(base, "PATCH", JSONObject().put("assignedUserId", person.id))
            }
        } + NessieMenuItem(session.inbox("reader.unassigned"), isSelected = holder.isEmpty(), enabled = actions.busy == null) {
            write(base, "PATCH", JSONObject().put("assignedUserId", JSONObject.NULL))
        }
        NessieMenu(listOf(peopleActions), session.inbox("reader.assigneeButton", "name" to assignee)) {
            NessieListRow(assignee, leading = NessieRowLeading.Avatar(assignee),
                meta = if (state.isEmpty()) null else session.inbox(if (state == "open") "filters.open" else "states.$state"),
                accessory = NessieRowAccessory.Chevron)
        }
    } else if (state.isNotEmpty()) PageNote(session.inbox(if (state == "open") "filters.open" else "states.$state"))
    if (permissions.optBoolean("canNote") || holder.isEmpty() && permissions.optBoolean("canClaim")) NessieButtonRow {
        if (holder.isEmpty() && permissions.optBoolean("canClaim")) {
            NessieButton(session.inbox("reader.assignToMe"), { write("$base/claim", "POST") },
                enabled = actions.busy == null, size = NessieButtonSize.Compact)
        }
        if (permissions.optBoolean("canNote")) NessieButton(session.inbox("tickets.create"), createTicket, size = NessieButtonSize.Compact)
    }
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
}

@Composable
private fun InboxClientDetails(
    session: PageSession, base: String, conversation: JSONObject, actions: PageActions, assignment: AssignmentRecovery,
) {
    val summary = conversation.obj("contact")
    val contactId = segment(summary.id)
    if (contactId.isEmpty()) {
        PageNote(session.inbox("crm.context.unknownSender"))
        return
    }
    val path = "/api/v1/comms/contacts/$contactId"
    val read = readPageWithPolicy(path to LocalGrantRevision.current, actions.version, clearOnAccessLoss = true) { session.get(path) }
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
        ContactDetails(session, actions, contact, linked = contact.optJSONObject("recordLink") != null,
            inbox = true, recovery = assignment)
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
internal fun InboxMessage(
    session: PageSession, message: JSONObject, conversation: JSONObject,
    base: String, actions: PageActions, permissions: JSONObject, translation: JSONObject,
    saveFile: (String, String) -> Unit,
    createTicket: (() -> Unit)? = null,
) {
    val incoming = message.text("kind") == "inbound"
    val deleted = message.optBoolean("deletedByCustomer")
    val sender = message.text("authorLabel").ifEmpty { message.text("senderLabel") }
        .ifBlank { if (incoming) conversation.text("customerLabel") else session.copy("Member") }
    val menu = buildList {
        if (!deleted && createTicket != null) {
            add(NessieMenuItem(session.inbox("tickets.createFromMessage"), onClick = createTicket))
        }
        if (!deleted && permissions.optBoolean("canManage") && segment(message.id).isNotEmpty() &&
            message.rows("attachments").any { it.text("fetch") == "failed" }) {
            add(NessieMenuItem(session.inbox("attachments.retry"), enabled = actions.busy == null) {
                actions.submit("attachments", session.inbox("tickets.retry")) {
                    session.post("/api/v1/comms/messages/${segment(message.id)}/attachments/retry", JSONObject())
                    actions.refresh()
                }
            })
        }
    }.let { if (it.isEmpty()) emptyList() else listOf(it) }
    val provider = conversation.rows("streams").firstOrNull { it.id == message.text("streamId") }
        ?.text("provider") ?: conversation.text("provider")
    val occurred = message.text("occurredAt")
    NessieMessageRow(sender, session.copy.date(occurred), { NessieAvatar(sender) }, menu = menu) {
        if (deleted) NessieText(session.copy("Message deleted"))
        else {
            val language = translation.text("targetLanguage")
            val raw = message.text("body")
            var translated by remember(base, message.id, raw, language) { mutableStateOf("") }
            var original by remember(base, message.id, language) { mutableStateOf(false) }
            val automatic = translation.optBoolean("active") && language.isNotEmpty()
            val cached = message.obj("translation").text("body")
            val display = translated.ifEmpty { if (automatic) cached else "" }
            NessieText(if (original || display.isEmpty()) raw else display, selectable = true)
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
        if (deleted) return@NessieMessageRow
        if (message.text("deliveryState") != "failed") {
            val receipt = session.inboxDelivery(message, provider, occurred)
            if (receipt.isNotEmpty()) NessieText(receipt, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
        } else {
            val failure = message.text("deliveryErrorCode")
            val credit = if (provider == "sms") smsRefusal(failure) else null
            if (credit != null) InboxFunding(session, credit)
            else if (failure in setOf("NEEDS_REAUTHORIZATION", "WINDOW_CLOSED", "RECIPIENT_UNAVAILABLE",
                    "RATE_LIMITED", "PROVIDER_REJECTED") && provider.isNotBlank()) {
                PageNote(session.inbox("messages.deliveryError.$failure", "provider" to session.inbox("providers.$provider")))
            } else PageNote(session.inbox("reader.delivery.failed"))
        }
        message.rows("attachments").forEach { file ->
            val name = file.text("name").ifEmpty { file.text("filename") }
                .ifEmpty { session.inbox("attachments." + file.text("kind")) }
            val path = file.text("downloadUrl").ifEmpty { file.text("url").ifEmpty { file.text("downloadPath") } }
            if (path.startsWith("/api/attachments/") || path.startsWith("$base/")) {
                key(path) {
                    PageAttachment(session, actions, name, path, file.attachmentContentType(), saveFile,
                        sizeBytes = file.optLong("sizeBytes", -1))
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
