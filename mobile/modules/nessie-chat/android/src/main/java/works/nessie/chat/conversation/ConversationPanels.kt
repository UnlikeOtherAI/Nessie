package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ConversationPanel(
    session: PageSession, route: ConversationRoute, channel: JSONObject, agent: JSONObject?,
    agents: List<JSONObject>, tab: String, move: ConversationMove?, access: TriggerAccess?,
    roomActions: PageActions,
) {
    val actions = if (tab == "agents") roomActions else rememberActions()
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    when (tab) {
        "files" -> ConversationMedia(session, route, false)
        "agents" -> ConversationAgents(session, route, channel, agents, actions)
        "automations" -> ConversationAutomations(session, route, actions)
        "triggers" -> if (agent != null && access != null) ConversationTriggers(session, route, agent, actions, move, access)
        "to-dos" -> agent?.let { ConversationTodos(session, it, actions) }
    }
}

internal fun JSONObject.conversationServes(channel: String): Boolean {
    if (text("homeChannelId") == channel) return true
    val values = optJSONArray("channelIds") ?: return false
    return (0 until values.length()).any { values.optString(it) == channel }
}

@Composable
internal fun ConversationAuthor(
    session: PageSession, route: ConversationRoute, author: JSONObject, agent: JSONObject?,
    name: String, close: () -> Unit,
) {
    val t = session.copy
    val actions = rememberActions()
    val availability = readPage(agent?.id.orEmpty(), actions.version) {
        if (agent == null) JSONObject() else session.get("/api/v1/agents/${segment(agent.id)}/availability")
    }
    NessieSheet(name, true, close) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (agent != null) {
            val note = agent.text("description")
            if (note.isNotEmpty()) NessieText(note)
            NessieText(t(when (agent.text("status")) {
                "error" -> "Failed"
                "executing" -> "Running"
                "thinking" -> "Thinking…"
                "waiting_approval", "waiting_input" -> "Waiting for an answer"
                "offline" -> "Offline"
                else -> "Idle"
            }))
            availability.value?.let { agentAvailabilityLabel(t, it) }?.let { NessieText(it) }
            NessieListRow(t("Conversations"), onClick = {
                actions.submit(agent.id, t("Try again")) {
                    val room = session.post("/api/v1/messaging/channels/conversations",
                        JSONObject().put("agentIds", JSONArray(listOf(agent.id))).put("userIds", JSONArray()))
                    if (room.id.isEmpty()) throw PageFailure("CONVERSATION_UNAVAILABLE")
                    close()
                    session.open("/channels/${segment(room.id)}")
                }
            })
        } else if (author.id.isNotEmpty() && author.id != session.route.user) {
            NessieListRow(t("Message"), onClick = {
                actions.submit(author.id, t("Try again")) {
                    val room = session.post("/api/v1/messaging/dm/${segment(author.id)}", JSONObject())
                    if (room.id.isEmpty()) throw PageFailure("CONVERSATION_UNAVAILABLE")
                    close()
                    session.open("/channels/${segment(room.id)}")
                }
            })
        }
        if (route.thread.isNotEmpty() && agent != null) {
            var reminders by remember { mutableStateOf(false) }
            NessieListRow(t("conversation.reminders"), isSelected = reminders, onClick = { reminders = !reminders })
            if (reminders) ConversationReminders(session, route)
        }
    }
}

@Composable
internal fun ConversationReminders(session: PageSession, route: ConversationRoute) {
    val actions = rememberActions()
    val t = session.copy
    val path = "${route.threadApi}/reminders"
    val read = readPage(path, actions.version) { session.page(path).rows("data") }
    var deleting by remember(path) { mutableStateOf("") }
    ConversationReadStatus(session, read, actions)
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    if (read.value?.isEmpty() == true) NessieEmptyState(t("conversation.noReminders"))
    read.value.orEmpty().forEach { reminder ->
        NessieListRow(reminder.text("message").ifEmpty { reminder.conversationLabel() },
            subtitle = t.date(reminder.text("dueAt").ifEmpty { reminder.text("runAt") }),
            onClick = { deleting = reminder.id })
    }
    val id = deleting
    NessieConfirm(id.isNotEmpty(), t("conversation.cancelReminder"), t("conversation.cancelReminder"), t("conversation.keep"), onConfirm = {
        actions.submit(id, t("Try again")) {
            session.exchange("$path/${segment(id)}", "DELETE")
            actions.refresh()
        }
    }, onDismiss = { deleting = "" })
}

@Composable
private fun ConversationTodos(session: PageSession, agent: JSONObject, actions: PageActions) {
    val t = session.copy
    val base = "/api/v1/agents/${segment(agent.id)}"
    val read = readPageWithPolicy(base, actions.version, clearOnAccessLoss = true) {
        session.page("$base/todo-items?limit=25")
    }
    var creating by remember(base) { mutableStateOf(false) }
    var name by remember(base) { mutableStateOf("") }
    var steps by remember(base) { mutableStateOf("") }
    var extra by remember(base, actions.version, LocalGrantRevision.current, read.accessLost) { mutableStateOf(emptyList<JSONObject>()) }
    var next by remember(base, actions.version, LocalGrantRevision.current, read.accessLost) { mutableStateOf<String?>(null) }
    NessieButton(t("New to-do"), { creating = true })
    ConversationReadStatus(session, read, actions)
    val itemsByPath = (read.value?.rows("data").orEmpty() + extra)
        .mapNotNull { conversationTodo(t, agent.id, it) }.distinctBy { it.path }
    itemsByPath.forEach { item ->
        NessieListRow(item.title, subtitle = item.detail, accessory = NessieRowAccessory.Chevron,
            onClick = { session.open(item.path) })
    }
    val cursor = next ?: conversationNext(read.value)
    if (cursor.isNotEmpty()) NessieLoadMore(
        if (actions.busy == "more") NessiePagingState.Loading else NessiePagingState.More,
        { actions.submit("more", t("Try again")) {
            val page = session.page(conversationQuery("$base/todo-items", "limit" to "25", "cursor" to cursor))
            extra = extra + page.rows("data")
            next = conversationNext(page)
        } },
    )
    val items = steps.lines().map(String::trim).filter(String::isNotEmpty)
    NessieSheet(t("New to-do"), creating, { creating = false },
        confirm = NessieSheetAction(t("Save"), enabled = name.trim().length in 1..120 &&
            items.size in 1..50 && items.all { it.length <= 200 }, isLoading = actions.busy != null) {
            actions.submit("todo", t("Try again")) {
                session.post("$base/todos", JSONObject().put("title", name.trim()).put("visibility", "private")
                    .put("steps", JSONArray(items.map { JSONObject().put("title", it).put("instructions", "") })))
                creating = false
                name = ""
                steps = ""
                actions.refresh()
            }
        }) {
        NessieFormField(t("Title")) { NessieTextField(name, { name = it }, t("Title")) }
        NessieFormField(t("Steps")) { NessieTextArea(steps, { steps = it }, t("Steps")) }
    }
}
