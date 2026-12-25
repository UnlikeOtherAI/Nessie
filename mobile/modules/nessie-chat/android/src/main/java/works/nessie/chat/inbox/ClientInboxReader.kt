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

    val name = if (value == null) "" else
        session.customerName(conversation.text("customerLabel"), conversation.text("provider"))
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
            InboxReaderFacts(session, conversation, messages)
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
        messages.forEachIndexed { index, message ->
            key(message.id) {
                InboxDaySeparator(session, message, messages.getOrNull(index - 1))
                InboxMessage(session, message, conversation, base, actions, permissions, value.obj("translation"), saveFile,
                    createTicket = if (permissions.optBoolean("canNote")) ({ ticketAnchor = message.id }) else null)
                InboxReaderAnnotations(session, base, message.id, actions, annotations,
                    conversation.optJSONObject("contact"))
            }
        }
        if (messages.isEmpty()) PageNote(session.inbox("reader.noMessages"))
        if (annotations.suggestions?.text("reviewStatus") == "deferred") {
            PageNote(session.inbox("crmSuggestions.checkDeferred"))
            PageButton(session.inbox("crmSuggestions.retry"), actions.busy == null) {
                actions.submit("suggestions", session.inbox("tickets.retry")) {
                    session.post("$base/crm-suggestions/retry", JSONObject())
                    actions.refresh()
                }
            }
        }
        InboxNewestAnchor(base, messages.lastOrNull()?.id)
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
    val revision = conversation.optInt("revision")
    fun write(path: String, method: String, body: JSONObject = JSONObject()) {
        actions.submitRecovering(path, { error ->
            if (error.accessLost) invalidate() else actions.refresh()
            val refused = error as? PageFailure
            session.inbox(when {
                refused?.detail?.text("code") == "ASSIGNEE_LANGUAGE_REQUIRED" -> "agentLine.languageRequired"
                refused?.code == "HTTP_409" -> "agentLine.changed"
                else -> "tickets.retry"
            })
        }) {
            session.exchange(path, method, body.put("expectedRevision", revision))
            actions.refresh()
        }
    }
    val canAssign = permissions.optBoolean("canAssign") && conversation.text("audience") != "personal"
    if (canAssign) {
        val path = clientsQuery("/api/v1/comms/assignees", mapOf("conversationId" to conversation.id))
        val people = readPage(path, actions.version) { session.get(path) }
        // Who can answer now comes first (`presence-order.ts`); without presence everyone reads as offline.
        val presence = readPage(path to "presence", actions.version) {
            session.get("/api/v1/identity/presence").rows("users")
                .associate { it.text("userId") to it.text("state") }
        }
        fun state(user: String) = presence.value?.get(user)?.takeIf { it == "online" || it == "away" } ?: "offline"
        val candidates = people.value?.rows("assignees").orEmpty()
            .sortedBy { listOf("online", "away", "offline").indexOf(state(it.id)) }
        if (people.failed) NessieErrorState(session.inbox("tickets.retry"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
        val assignee = conversation.text("assignedUserLabel").ifEmpty { session.inbox("reader.unassigned") }
        val peopleActions = candidates.map { person ->
            val status = session.inbox("dashboard.members.status." + state(person.id))
            NessieMenuItem(person.text("label") + " · " + status, isSelected = person.id == holder,
                enabled = actions.busy == null) {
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
    } else {
        // Without assign rights the holder is still read, just not changed.
        val assignee = conversation.text("assignedUserLabel").ifEmpty { session.inbox("reader.unassigned") }
        if (conversation.text("audience") == "personal") PageNote(session.inbox("audience.onlyYou"))
        else NessieListRow(assignee, leading = NessieRowLeading.Avatar(assignee))
        if (state.isNotEmpty()) PageNote(session.inbox(if (state == "open") "filters.open" else "states.$state"))
    }
    // Claiming takes only an unassigned conversation; a manager may also take one over from a colleague.
    val me = session.route.user
    val canTake = holder != me && permissions.optBoolean("canClaim") && (holder.isEmpty() || canAssign) &&
        conversation.text("audience") != "personal"
    val takesOver = holder.isEmpty() &&
        conversation.obj("automation").text("state") in setOf("on", "working", "paused_by_agent", "paused_limit")
    if (permissions.optBoolean("canNote") || canTake) NessieButtonRow {
        if (canTake) {
            NessieButton(session.inbox(if (takesOver) "agentLine.takeOver" else "reader.assignToMe"), {
                if (holder.isEmpty()) write("$base/claim", "POST")
                else write(base, "PATCH", JSONObject().put("assignedUserId", me))
            }, enabled = actions.busy == null, size = NessieButtonSize.Compact)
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
    InboxAgentLine(session, base, conversation, actions, invalidate)
    InboxConversationDoorways(session, conversation.id, actions)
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
    val reporter = conversation.rows("streams").firstNotNullOfOrNull { it.optJSONObject("nessieSupport") }
    val contactId = segment(summary.id)
    if (contactId.isEmpty()) {
        PageNote(session.inbox("crm.context.unknownSender"))
        InboxSupportFacts(session, reporter)
        return
    }
    val path = "/api/v1/comms/contacts/$contactId"
    val read = readPageWithPolicy(path to LocalGrantRevision.current, actions.version, clearOnAccessLoss = true) { session.get(path) }
    if (read.failed) NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
    val contact = read.value?.obj("contact") ?: return
    if (contact.text("teamId") != session.route.team) return
    NessieSection(title = session.inbox("crm.context.title")) {
        PageNote(session.customerName(contact.text("label").ifEmpty { conversation.text("customerLabel") },
            conversation.text("provider")))
        val link = contact.obj("recordLink")
        val key = link.obj("key")
        PageButton(session.inbox("crm.context.open")) {
            session.open(if (link.text("status") == "ready") "/comms/customers/${segment(key.text("provider"))}/" +
                "${segment(session.route.team)}/${segment(key.text("recordId"))}" else "/comms/customers/$contactId")
        }
        val record = link.obj("record")
        listOf("companyLabel", "lifecycle").map(record::text).filter(String::isNotBlank).forEach { PageNote(it) }
        InboxSupportFacts(session, reporter)
    }
    if (read.value?.text("status") == "ready") {
        ContactDetails(session, actions, contact, linked = contact.optJSONObject("recordLink") != null,
            inbox = true, recovery = assignment)
    }
    NessieSection(title = session.inbox("crm.assignment.addresses")) {
        conversation.rows("streams").forEach { stream ->
            val identity = contact.rows("identities").firstOrNull { it.id == stream.text("identityId") }
            val address = identity?.let(::contactsChannelKey).orEmpty().ifEmpty { stream.text("customerAddress") }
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
                val options = data.rows("stages").map {
                    ClientsStageOption(it.text("key"), session.inboxStageLabel(it), clientsStage(it))
                }
                ClientsStageMarkPicker(session.inbox("outbox.sales.title"), data.text("stage"), options) { key ->
                    actions.submit("lifecycle", session.inbox("tickets.retry")) {
                        session.exchange(lifecycle, "PATCH", JSONObject().put("streamId", stream.id)
                            .put("expectedGeneration", data.optInt("generation")).put("stage", key))
                        actions.refresh()
                    }
                }
            }
        }
    }
}
