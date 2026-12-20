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
    val initial = saved.optJSONObject("request")
    var pending by remember(store) { mutableStateOf(initial) }
    val targets = data.rows("replyTargets")
    var choice by remember(store) { mutableStateOf(initial?.text("agentEndpointId").orEmpty()) }
    val target = targets.firstOrNull { it.text("endpointId") == choice } ?: targets.firstOrNull()
    var draft by remember(store) { mutableStateOf(initial?.text("content").orEmpty()) }
    var selected by remember(store) {
        val ids = initial?.obj("selection")?.optJSONArray("messageIds") ?: JSONArray()
        mutableStateOf((0 until ids.length()).map(ids::getString).toSet())
    }
    val editable = pending == null && actions.busy == null
    val sources = data.rows("sources").associateBy { it.id }
    val allowed = messages.filter { message ->
        val source = sources[message.text("conversationId")]
        message.text("kind") == "inbound" && !message.optBoolean("deletedByCustomer") &&
            source?.obj("permissions")?.optBoolean("canNote") == true
    }.map { it.id }.toSet()
    for (message in messages) {
        val source = sources[message.text("conversationId")] ?: continue
        key(message.id) {
            val stream = source.rows("streams").firstOrNull { it.id == message.text("streamId") }
            val subject = stream?.text("subject").orEmpty().ifEmpty { source.text("topic") }.ifEmpty { source.text("customerLabel") }
            val checked = message.id in selected
            if (message.id in allowed && editable && target != null && (checked || selected.size < 200)) {
                NessieSwitchRow(subject, checked, { include ->
                    selected = if (include) selected + message.id else selected - message.id
                })
            } else if (subject.isNotEmpty()) PageNote(subject)
            InboxMessage(session, message, source, "$CLIENT_CONVERSATIONS/${segment(source.id)}", actions,
                JSONObject(), JSONObject(), saveFile)
            PageButton(session.inbox("sender.openConversation")) {
                session.open(clientsQuery("/comms/conversations/" + segment(source.id),
                    session.clientsQueryValues() - "sender"))
            }
        }
    }
    for (activity in data.rows("activities")) key(activity.text("threadId")) {
        InboxSenderActivity(session, activity, actions)
    }
    if (targets.isEmpty() && pending == null) { PageNote(session.inbox("sender.noAgent")); return }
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
    val unavailable = !allowed.containsAll(selected)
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
