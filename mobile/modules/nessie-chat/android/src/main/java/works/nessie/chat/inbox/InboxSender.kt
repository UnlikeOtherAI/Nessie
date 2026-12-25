package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun InboxSenderRequest(
    session: PageSession, base: String, args: Map<String, String?>, data: JSONObject,
    messages: List<JSONObject>, actions: PageActions, saveFile: (String, String) -> Unit,
) {
    val lane = clientsQuery("$base/sender", args)
    val store = rememberClientDraftStore(session, "sender/$lane")
    val receipt = readPage(store, actions.version) { store.read() }
    if (receipt.failed) {
        NessieErrorState(session.inbox("reader.deliveryUnknown"), onRetry = actions::refresh)
        return
    }
    val saved = receipt.value ?: return
    // Unsent instructions and ticked emails are kept, so leaving the screen loses neither.
    val writing = rememberClientDraftStore(session, "sender-writing/$lane")
    val unsent = readPage(writing, 0) { writing.read() }
    if (unsent.failed) {
        NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
        return
    }
    val kept = unsent.value ?: return
    val initial = saved.optJSONObject("request")
    var pending by remember(store) { mutableStateOf(initial) }
    val targets = data.rows("replyTargets")
    var choice by remember(store) { mutableStateOf(initial?.text("agentEndpointId").orEmpty()) }
    val target = targets.firstOrNull { it.text("endpointId") == choice } ?: targets.firstOrNull()
    var draft by remember(store) { mutableStateOf(initial?.text("content") ?: kept.text("content")) }
    var selected by remember(store) {
        val ids = (if (initial != null) initial.obj("selection").optJSONArray("messageIds")
            else kept.optJSONArray("messageIds")) ?: JSONArray()
        mutableStateOf((0 until ids.length()).map(ids::getString).toSet())
    }
    val editable = pending == null && actions.busy == null
    fun keep() = writing.enqueueEdit(JSONObject().put("content", draft).put("messageIds", JSONArray(selected.toList())))
    val sources = data.rows("sources").associateBy { it.id }
    val allowed = messages.filter { message ->
        val source = sources[message.text("conversationId")]
        message.text("kind") == "inbound" && !message.optBoolean("deletedByCustomer") &&
            source?.obj("permissions")?.optBoolean("canNote") == true
    }.map { it.id }.toSet()
    val threads = remember(base) { mutableStateMapOf<String, InboxAgentThread>() }
    for (activity in data.rows("activities")) key(activity.text("threadId")) {
        InboxAgentThreadReader(session, activity, actions) { thread, read ->
            if (read == null) threads.remove(thread) else threads[thread] = read
        }
    }
    val endpoints = readPage(CLIENT_ENDPOINTS, 0) { session.get(CLIENT_ENDPOINTS).rows("endpoints") }
    if (threads.values.any { it.earlier != null }) PageButton(session.inbox("reader.earlierMessages")) {
        threads.values.mapNotNull { it.earlier }.forEach { it() }
    }
    // Emails and what the agents said stand in one order, by time.
    val timeline = (messages.map { Triple(it.text("occurredAt"), it, null as InboxAgentThread?) } +
        threads.values.flatMap { read -> read.rows.map { Triple(it.text("createdAt"), it, read) } })
        .sortedWith(compareBy({ it.first }, { it.second.id }))
    for ((_, message, read) in timeline) key(message.id) {
        // Branches, not `return@key`: the compiler turns that jump into a class D8 cannot write.
        val source = sources[message.text("conversationId")]
        if (read != null) {
            ReadOnlyMessage(session, message)
            // Approval and question cards are answered where the agent asked them.
            ConversationCards(session, message, read.channel, read.thread, actions::refresh)
        } else if (source != null) {
            val stream = source.rows("streams").firstOrNull { it.id == message.text("streamId") }
            val subject = stream?.text("subject").orEmpty().ifEmpty { source.text("topic") }
                .ifEmpty { session.customerName(source.text("customerLabel"), source.text("provider")) }
            val checked = message.id in selected
            if (message.id in allowed && editable && target != null && (checked || selected.size < 200)) {
                NessieSwitchRow(subject, checked, { include ->
                    selected = if (include) selected + message.id else selected - message.id
                    keep()
                })
            } else if (subject.isNotEmpty()) PageNote(subject)
            val mailbox = endpoints.value.orEmpty().firstOrNull { it.id == stream?.text("endpointId") }
                ?.text("address").orEmpty()
            if (mailbox.isNotEmpty()) InboxCaption(mailbox)
            InboxMessage(session, message, source, "$CLIENT_CONVERSATIONS/${segment(source.id)}", actions,
                JSONObject(), JSONObject(), saveFile)
            PageButton(session.inbox("sender.openConversation")) {
                session.open(clientsQuery("/comms/conversations/" + segment(source.id),
                    session.clientsQueryValues() - "sender"))
            }
        }
    }
    for (activity in data.rows("activities")) {
        val thread = segment(activity.text("threadId"))
        val channel = segment(activity.text("channelId"))
        if (thread.isNotBlank() && channel.isNotBlank()) PageButton(session.inbox("agentLine.activity")) {
            session.open("/channels/$channel/threads/$thread")
        }
    }
    InboxNewestAnchor(base, timeline.lastOrNull()?.second?.id)
    if (targets.isEmpty() && pending == null) {
        PageNote(session.inbox("sender.noAgent"))
        val endpoint = segment(data.rows("sources").firstOrNull()?.text("endpointId").orEmpty())
        if (endpoint.isNotEmpty()) PageButton(session.inbox("navigation.settings")) {
            session.open("/comms/accounts/$endpoint")
        }
        return
    }
    if (editable) {
        if (targets.size > 1) InboxChoice(target?.text("label").orEmpty(), targets.map { row ->
            row.text("label") to { choice = row.text("endpointId") }
        })
    }
    if (pending == null && target != null) {
        PageNote(session.inbox("sender.askAgent", "agent" to target.obj("agent").text("name")))
        PageNote(session.inbox(if (selected.isEmpty()) "sender.all" else "sender.selected",
            "count" to if (selected.isEmpty()) data.optInt("emailCount") else selected.size))
    }
    if (editable && selected.isNotEmpty()) PageButton(session.inbox("sender.clear")) {
        selected = emptySet()
        keep()
    }
    val unavailable = !allowed.containsAll(selected)
    if (editable && unavailable) PageButton(session.inbox("sender.all", "count" to data.optInt("emailCount"))) {
        selected = emptySet()
        keep()
    }
    NessieTextArea(draft, { draft = it; keep() }, session.inbox("sender.instructions"), enabled = editable)
    if (pending != null && actions.busy == null) PageNote(session.inbox("sender.retryHelp"))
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
            writing.clear()
            pending = null
            draft = ""
            selected = emptySet()
            actions.refresh()
        }
    }
}
