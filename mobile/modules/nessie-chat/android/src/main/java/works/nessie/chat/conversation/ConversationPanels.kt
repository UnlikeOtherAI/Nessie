package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ConversationPanel(
    session: PageSession, route: ConversationRoute, channel: JSONObject, agent: JSONObject?,
    agents: List<JSONObject>, tab: String, move: ConversationMove?,
) {
    val actions = rememberActions()
    val t = session.copy
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    when (tab) {
        "files" -> ConversationMedia(session, route, false)
        "agents" -> ConversationAgents(session, route, channel, agents, channel.optBoolean("viewerCanManage"), actions)
        "automations" -> ConversationAutomations(session, route, actions)
        "triggers" -> agent?.let { ConversationTriggers(session, route, it, actions, move) }
        "to-dos" -> agent?.let { ConversationTodos(session, it, actions) }
    }
}

@Composable
internal fun ConversationAgents(
    session: PageSession, route: ConversationRoute, channel: JSONObject, agents: List<JSONObject>,
    canManage: Boolean, actions: PageActions,
) {
    val t = session.copy
    var selected by remember(route.channel) { mutableStateOf<JSONObject?>(null) }
    val linked = agents.filter { it.conversationServes(route.channel) }
    var adding by remember(route.channel) { mutableStateOf(false) }
    if (canManage) NessieButton(t("conversation.addAgent"), { adding = true })
    linked.forEach { agent ->
        NessieListRow(agent.conversationLabel(), subtitle = agent.text("description"),
            accessory = NessieRowAccessory.Chevron, onClick = { selected = agent })
    }
    channel.rows("personalAssistantPresences").forEach { presence ->
        NessieListRow(presence.conversationLabel().ifEmpty { t("Personal Assistant") })
    }
    NessieSheet(t("conversation.addAgent"), adding, { adding = false }) {
        agents.filterNot { it.conversationServes(route.channel) }.forEach { agent ->
            NessieListRow(agent.conversationLabel(), onClick = {
                actions.submit(agent.id, t("Try again")) {
                    session.post("/api/v1/agents/${segment(agent.id)}/bindings",
                        JSONObject().put("channelId", route.channel))
                    adding = false
                    actions.refresh()
                }
            })
        }
    }
    selected?.let { agent ->
        ConversationAuthor(session, route, JSONObject(), agent, agent.conversationLabel(), { selected = null },
            if (!canManage) null else ({
                actions.submit(agent.id, t("Try again")) {
                    session.exchange("/api/v1/agents/${segment(agent.id)}/bindings/${segment(route.channel)}", "DELETE")
                    selected = null
                    actions.refresh()
                }
            }))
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
    name: String, close: () -> Unit, remove: (() -> Unit)? = null,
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
            val status = availability.value?.text("status").orEmpty()
            if (status.isNotEmpty()) NessieText(status)
            NessieListRow(t("Conversations"), onClick = {
                actions.submit(agent.id, t("Try again")) {
                    val room = session.post("/api/v1/messaging/channels/conversations",
                        JSONObject().put("agentIds", JSONArray(listOf(agent.id))).put("userIds", JSONArray()))
                    if (room.id.isEmpty()) throw PageFailure("CONVERSATION_UNAVAILABLE")
                    close()
                    session.open("/channels/${segment(room.id)}")
                }
            })
            remove?.let { NessieListRow(t("conversation.removeAgent"), destructive = true, onClick = it) }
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
    val read = readPage(base, actions.version) { session.page("$base/todo-items?limit=25") }
    var creating by remember(base) { mutableStateOf(false) }
    var name by remember(base) { mutableStateOf("") }
    var steps by remember(base) { mutableStateOf("") }
    var extra by remember(base, actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    var next by remember(base, actions.version) { mutableStateOf<String?>(null) }
    NessieButton(t("New to-do"), { creating = true })
    ConversationReadStatus(session, read, actions)
    (read.value?.rows("data").orEmpty() + extra).distinctBy { it.id }.forEach { item ->
        NessieListRow(item.conversationLabel(), subtitle = item.text("status"))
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

@Composable
private fun ConversationTriggers(
    session: PageSession, route: ConversationRoute, agent: JSONObject, actions: PageActions, move: ConversationMove?,
) {
    val t = session.copy
    val path = "/api/v1/workflows/agents/${segment(agent.id)}/triggers?state=live"
    val read = readPage(path, actions.version) { session.page(path).rows("data") }
    ConversationReadStatus(session, read, actions)
    if (move?.offered == true) NessieButton(t("conversation.moveUpdates"), move.send, enabled = !move.busy)
    read.value.orEmpty().filter {
        route.thread.isEmpty() || it.text("targetThreadId") == route.thread
    }.forEach { trigger ->
        val status = trigger.text("status")
        val base = "/api/v1/workflows/triggers/${segment(trigger.id)}"
        NessieListRow(trigger.conversationLabel().ifEmpty { trigger.text("type") }, subtitle = status)
        if (status in setOf("active", "paused", "error")) {
            val pause = status == "active"
            NessieButton(t(if (pause) "Pause" else "Resume"), {
                actions.submit(trigger.id, t("Try again")) {
                    session.post(base + if (pause) "/pause" else "/resume", JSONObject())
                    actions.refresh()
                }
            }, enabled = actions.busy == null)
        }
    }
}

@Composable
private fun ConversationAutomations(session: PageSession, route: ConversationRoute, actions: PageActions) {
    val t = session.copy
    val base = "/api/v1/workflows/workflow-installations"
    val read = readPage(base to route.channel, actions.version) {
        session.page(conversationQuery(base, "channelId" to route.channel, "limit" to "100")).rows("data")
    }
    ConversationReadStatus(session, read, actions)
    if (read.value?.isEmpty() == true) NessieEmptyState(t("conversation.noAutomations"))
    read.value.orEmpty().forEach { installation ->
        val id = installation.id
        val state = installation.text("status")
        NessieListRow(installation.conversationLabel().ifEmpty { installation.obj("workflow").conversationLabel() },
            subtitle = state)
        if (state == "active") NessieButton(t("Run now"), {
            actions.submit(id, t("Try again")) {
                session.post("$base/${segment(id)}/run", JSONObject())
                actions.refresh()
            }
        }, enabled = actions.busy == null)
    }
}

