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
        "files" -> ConversationMedia(session, route, false,
            agent?.takeIf { channel.text("type") == "dm" })
        "agents" -> ConversationAgents(session, route, channel, agents, actions)
        "automations" -> ConversationAutomations(session, route, actions)
        "triggers" -> if (agent != null) {
            val dashboard = channel.text("dashboardId")
            if (dashboard.isNotEmpty()) ConversationDashboardTriggers(session, dashboard, agent, actions)
            else if (access != null) ConversationTriggers(session, route, agent, actions, move, access, channel)
        }
        "to-dos" -> agent?.let { ConversationTodos(session, it, actions) }
    }
}

internal fun JSONObject.conversationServes(channel: String): Boolean {
    if (text("homeChannelId") == channel) return true
    val values = optJSONArray("channelIds") ?: return false
    return (0 until values.length()).any { values.optString(it) == channel }
}

/** The header's sign that follow-ups are pending, and the sheet that lists them (`ConversationSurfaceHeader`). */
@Composable
internal fun rememberReminderDoorway(session: PageSession, route: ConversationRoute, eligible: Boolean): NessieBarAction? {
    var open by remember(route.thread) { mutableStateOf(false) }
    var version by remember(route.thread) { mutableIntStateOf(0) }
    if (!eligible) return null
    val path = "${route.threadApi}/reminders"
    val pending = readPage(path to "header", version) {
        val page = session.get(path)
        page.rows("reminders").isNotEmpty() || page.text("nextCursor").isNotEmpty()
    }
    RefreshWhileShown { version++ }
    val title = session.copy("Follow-up reminders")
    if (open) NessieSheet(title, true, { open = false; version++ }) { ConversationReminders(session, route) }
    return if (pending.value != true) null else NessieBarAction(NessieIconName.Notifications, title) { open = true }
}

@Composable
internal fun ConversationReminders(session: PageSession, route: ConversationRoute) {
    val actions = rememberActions()
    val t = session.copy
    val path = "${route.threadApi}/reminders"
    val read = readPage(path, actions.version) { session.get(path) }
    var deleting by remember(path) { mutableStateOf("") }
    var older by remember(path, actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    var cursor by remember(path, actions.version, read.value) { mutableStateOf(read.value?.text("nextCursor").orEmpty()) }
    ConversationReadStatus(session, read, actions)
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    val reminders = (read.value?.rows("reminders").orEmpty() + older).distinctBy { it.id }
    if (read.value != null && reminders.isEmpty()) NessieEmptyState(t("conversation.noReminders"))
    reminders.forEach { reminder ->
        NessieListRow(reminder.text("note"), subtitle = t("Due %@", t.date(reminder.text("dueAt"))),
            onClick = { deleting = reminder.id })
    }
    if (cursor.isNotEmpty()) NessieLoadMore(
        if (actions.busy == "more") NessiePagingState.Loading else NessiePagingState.More,
        { actions.submit("more", t("Reminders could not be loaded.")) {
            val page = session.get(conversationQuery(path, "cursor" to cursor))
            older = older + page.rows("reminders")
            cursor = page.text("nextCursor")
        } })
    val id = deleting
    NessieConfirm(id.isNotEmpty(), t("conversation.cancelReminder"), t("conversation.cancelReminder"), t("conversation.keep"), onConfirm = {
        actions.submit(id, t("This reminder could not be cancelled.")) {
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
    itemsByPath.forEach { item -> key(item.path) {
        val mayOpenPage = LocalAgentPagesAllowed.current
        val thread = item.thread
        val target = when {
            mayOpenPage -> item.path
            thread.isEmpty() -> null
            else -> {
                val path = "/api/v1/agents/threads/${segment(thread)}/conversation"
                val linked = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) { session.get(path) }
                val channel = linked.value?.obj("channel")?.id.orEmpty()
                if (!linked.rosterReady || linked.value?.id != thread || channel.isEmpty()) null
                else {
                    val address = "/channels/${segment(channel)}/threads/${segment(thread)}"
                    // The tab changes in place. Give even this thread a separate visit for Back.
                    if (session.route.address == "$address?tab=messages") address else "$address?tab=messages"
                }
            }
        }
        NessieListRow(item.title, subtitle = item.detail,
            accessory = if (target != null) NessieRowAccessory.Chevron else null,
            onClick = target?.let { path -> ({ session.open(path) }) })
    } }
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
