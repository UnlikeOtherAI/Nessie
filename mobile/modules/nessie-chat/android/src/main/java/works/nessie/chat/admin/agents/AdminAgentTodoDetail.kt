package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** One to-do of an agent, or one template, on a page of its own. */
@Composable
internal fun AdminAgentTodoPage(session: AdminSession, agentId: String, itemId: String, isTemplate: Boolean) {
    val actions = rememberAdminAgentActions(session)
    var title by remember { mutableStateOf("") }
    val path = AdminAgentPath.agent(agentId, if (isTemplate) "/todo-templates/" else "/todos/") + segment(itemId)
    val failure = session.adminText("agents.todos.detail.loadFailed")
    val missing = session.adminText("agents.todos.detail.notFound")
    AdminScreen(
        session.page, title.ifEmpty { session.adminText("agents.todos.detail.title") },
        onRefresh = { actions.refresh() },
    ) {
        AdminAgentLoad(
            session, AdminAgentPath.agent(agentId), actions.version, failure = failure, missing = missing,
        ) { agent ->
            AdminAgentLoad(
                session, path, actions.version, poll = if (isTemplate) null else 10, failure = failure,
                missing = missing,
            ) { answer ->
                val item = answer.obj("data")
                val named = item.text(if (isTemplate) "name" else "title")
                LaunchedEffect(named) { title = named }
                AdminAgentLoad(session, "/api/v1/messaging/channels", failure = failure) { channels ->
                    val rules = AdminAgentTodoRules(AdminAgentRecord(agent.obj("data")), channels.rows("data"))
                    AdminAgentStack {
                        if (isTemplate) AdminAgentTemplateView(session, item, rules, actions)
                        else TodoView(session, item, rules, actions)
                    }
                }
            }
        }
    }
}

/** A checklist being worked through, and how to start, steer and stop it. */
@Composable
private fun TodoView(
    session: AdminSession, todo: JSONObject, rules: AdminAgentTodoRules, actions: AdminAgentActions,
) {
    val path = AdminAgentPath.agent(rules.agent.id, "/todos/") + segment(todo.id)
    val active = todo.text("status") in setOf("open", "running")
    val editable = rules.canChange(todo, session.viewer) && todo.text("status") != "cancelled"
    val canMake = session.viewer.isOwnerOrAdmin || rules.hasHome
    var making by remember { mutableStateOf(false) }
    val act: (String, String, String, JSONObject) -> Unit = { id, tail, failure, body ->
        actions.run(id, failure) {
            session.post(path + tail, body)
            actions.refresh()
        }
    }
    var linked by remember(todo.id, todo.text("threadId")) { mutableStateOf<String?>(null) }
    TodoOverview(session, todo) { linked = it }
    if (active && todo.text("activeRunId").isEmpty()) StartTodo(session, todo, rules, actions, linked) { channel ->
        act("run", "/run", session.adminText("agents.todos.startFailed"), agentBody("channelId" to channel))
    }
    if (active && editable) AdminAgentButton(
        session.adminText("agents.todos.instances.cancelTodo"), icon = NessieIconName.Close, destructive = true,
        busy = actions.busy == "cancel", enabled = actions.busy == null,
    ) { act("cancel", "/cancel", session.adminText("agents.todos.cancelFailed"), JSONObject()) }
    AdminAgentProblem(actions)
    todo.rows("steps").forEachIndexed { index, step ->
        key(step.text("key"), index) {
            TodoStep(session, step, index + 1, editable, actions.busy == null) { status ->
                act(
                    "step", "/steps/" + segment(step.text("key")),
                    session.adminText("agents.todos.updateStepFailed"), agentBody("status" to status),
                )
            }
        }
    }
    AdminAgentButton(
        session.adminText("agents.todos.detail.makeTemplate"), icon = NessieIconName.Copy,
        enabled = canMake && actions.busy == null,
    ) { making = true }
    if (!canMake) AdminAgentLine(session.adminText("agents.todos.ownerOnly"))
    NessieSheet(
        session.adminText("agents.todos.editor.templateDialogTitle"), making, { making = false },
        size = NessieSheetSize.Large,
    ) {
        AdminAgentTodoEditor(session, rules.agent, AdminAgentTodoMode.Make(todo), rules.hasHome) { making = false }
    }
}

@Composable
private fun TodoOverview(session: AdminSession, todo: JSONObject, onLinked: (String?) -> Unit) {
    val words = session.agentWords
    val status = todo.text("status")
    val thread = todo.text("threadId")
    NessieSection {
        NessieListRow(
            session.adminText(
                "agents.todos.instances.progress", "done" to words.number(AdminAgentTodoRules.done(todo)),
                "total" to words.number(todo.rows("steps").size), "date" to words.date(todo.text("createdAt")),
            ),
            subtitle = agentJoined(
                AdminAgentTodoRules.visibility(session, todo.text("visibility")),
                session.adminText("agents.todos.table.updatedAt", "date" to words.date(todo.text("updatedAt"))),
            ),
            leading = NessieRowLeading.Icon(NessieIconName.Checklist),
            accessory = NessieRowAccessory.Pill(
                session.adminText("agents.todos.status." + status), AdminAgentTodoRules.tone(status),
            ),
        )
    }
    if (thread.isEmpty()) return
    AdminAgentLoad(session, "/api/v1/agents/threads/" + segment(thread) + "/conversation", quiet = true) { answer ->
        val channel = answer.obj("data").obj("channel").id
        if (answer.obj("data").id != thread || channel.isEmpty()) return@AdminAgentLoad
        DisposableEffect(channel) {
            onLinked(channel)
            onDispose { onLinked(null) }
        }
        NessieSection {
            NessieListRow(
                session.adminText("agents.todos.instances.openThread"),
                leading = NessieRowLeading.Icon(NessieIconName.Message), accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/channels/" + segment(channel) + "/threads/" + segment(thread)) },
            )
        }
    }
}

/** The room a to-do runs in, and the button that starts it there. */
@Composable
private fun StartTodo(
    session: AdminSession, todo: JSONObject, rules: AdminAgentTodoRules, actions: AdminAgentActions,
    linked: String?, start: (String) -> Unit,
) {
    val rooms = rules.rooms(todo.text("visibility")).filter { it.optBoolean("viewerIsMember") }
    if (rooms.isEmpty()) return AdminAgentNote(session.adminText("agents.todos.instances.noChannel"))
    var room by remember(todo.id) { mutableStateOf("") }
    val target = if (room.isNotEmpty()) rooms.firstOrNull { it.id == room }
        else rooms.firstOrNull { it.id == linked } ?: rooms.singleOrNull()
    val label = session.adminText("agents.todos.instances.channelForRun")
    AdminAgentField(label) {
        NessieSelect(
            label, target?.id, { room = it }, options = rooms.map {
                NessieOption(it.id, (if (it.text("type") == "dm") "" else "#") + it.text("label"))
            },
            enabled = actions.busy == null,
        )
    }
    AdminAgentButton(
        session.adminText("agents.todos.instances.runNow"), icon = NessieIconName.Play,
        variant = NessieButtonVariant.Primary, busy = actions.busy == "run", enabled = actions.busy == null && target != null,
    ) { target?.let { start(it.id) } }
}

@Composable
private fun TodoStep(
    session: AdminSession, step: JSONObject, number: Int, editable: Boolean, free: Boolean, move: (String) -> Unit,
) {
    val status = step.text("status")
    val changed = when (step.text("updatedByActorType")) {
        "" -> session.adminText("agents.todos.instances.notChangedYet")
        "agent" -> session.adminText("agents.todos.instances.changedByAgent")
        else -> session.adminText("agents.todos.instances.changedByPerson")
    }
    NessieSection {
        NessieListRow(
            "$number. " + step.text("title"),
            subtitle = agentJoined(step.text("note"), step.text("instructions"), changed, separator = "\n"),
            accessory = NessieRowAccessory.Pill(
                session.adminText("agents.todos.stepStatus." + status), AdminAgentTodoRules.tone(status),
            ),
            titleLines = 4, subtitleLines = 40,
        )
    }
    if (!editable) return
    val label = session.adminText(
        "agents.todos.instances.stepStatusLabel", "number" to number, "title" to step.text("title"),
    )
    AdminAgentField(label) {
        NessieSelect(
            label, status, { if (it != status) move(it) },
            options = AdminAgentTodoRules.statuses.map {
                NessieOption(it, session.adminText("agents.todos.stepStatus." + it))
            },
            enabled = free,
        )
    }
}
