package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The words and rules every to-do screen of an agent shares. */
internal class AdminAgentTodoRules(val agent: AdminAgentRecord, private val channels: List<JSONObject>) {
    /** The Personal Assistant and the built-in agents keep each person's to-dos to that person. */
    val personal: Boolean get() = agent.isAssistant || agent.slug.isNotEmpty()

    private val bound: List<JSONObject>
        get() {
            val joined = agent.value.agentTexts("channelIds").toSet()
            return channels.filter { it.id in joined }
        }

    private fun isHome(channel: JSONObject): Boolean =
        channel.text("type") == "dm" && channel.text("visibility") == "private" &&
            !channel.optBoolean("isGroupDm") && channel.text("dmUserId").isEmpty()

    val hasHome: Boolean get() = personal || bound.any(::isHome)

    /** The rooms a to-do may run in: a private one only in the reader's own conversation with the agent. */
    fun rooms(visibility: String): List<JSONObject> {
        val own = if (agent.isAssistant) "personal_assistant" else "system_agent"
        return bound.filter {
            (visibility != "private" || isHome(it)) && (!personal || it.text("systemChannelType") == own)
        }
    }

    fun canChange(todo: JSONObject, viewer: AdminViewer): Boolean {
        if (viewer.isOwnerOrAdmin) return true
        if (viewer.userId.isEmpty()) return false
        return personal || todo.text("createdByUserId") == viewer.userId || agent.owner == viewer.userId
    }

    companion object {
        const val STEPS = 50
        const val STEP_TITLE = 200
        const val STEP_WORDS = 2000
        const val NAME = 120
        const val DESCRIPTION = 500
        val statuses = listOf("pending", "running", "completed", "failed", "skipped")

        fun visibility(session: AdminSession, value: String): String =
            if (value == "private") session.adminText("agents.todos.visibility.private")
            else session.adminText("agents.todos.visibility.team")

        fun tone(status: String): NessieTone = when (status) {
            "running", "open" -> NessieTone.Info
            "completed", "active" -> NessieTone.Success
            "failed" -> NessieTone.Danger
            "draft" -> NessieTone.Warning
            else -> NessieTone.Neutral
        }

        fun done(todo: JSONObject): Int = todo.rows("steps").count { it.text("status") == "completed" }
    }
}

/** An agent's to-dos and the templates they start from. */
@Composable
internal fun AdminAgentTodos(session: AdminSession, agent: AdminAgentRecord, reload: () -> Unit) {
    if (!agent.todosEnabled) return AdminAgentTodosSwitch(session, agent, reload)
    val personal = AdminAgentTodoRules(agent, emptyList()).personal
    var version by remember { mutableIntStateOf(0) }
    var creating by remember { mutableStateOf(false) }
    AdminAgentLine(
        if (personal) session.adminText("agents.todos.templates.privateDescription")
        else session.adminText("agents.todos.table.description"),
    )
    AdminAgentButton(session.adminText("agents.todos.table.newItem"), icon = NessieIconName.Plus) { creating = true }
    AdminAgentFeed(
        session, AdminAgentPath.agent(agent.id, "/todo-items"), version,
        failure = session.adminText("agents.todos.loadFailed"),
    ) { rows ->
        if (rows.isEmpty()) {
            NessieEmptyState(session.adminText("agents.todos.table.empty"), icon = NessieIconName.Checklist)
        } else {
            NessieSection {
                for (row in rows) key(row.obj("todo").id + row.obj("template").id) {
                    if (row.text("kind") == "todo") TodoRow(session, agent.id, row.obj("todo"))
                    else TemplateRow(session, agent.id, row.obj("template"))
                }
            }
        }
    }
    NessieSheet(
        session.adminText("agents.todos.editor.todoDialogTitle"), creating, { creating = false },
        size = NessieSheetSize.Large,
    ) {
        AdminAgentTodoEditor(session, agent, AdminAgentTodoMode.New, hasHome = personal) {
            creating = false
            version++
        }
    }
}

@Composable
private fun TodoRow(session: AdminSession, agentId: String, todo: JSONObject) {
    val words = session.agentWords
    val status = todo.text("status")
    NessieListRow(
        todo.text("title"),
        subtitle = agentJoined(
            AdminAgentTodoRules.visibility(session, todo.text("visibility")),
            session.adminText(
                "agents.todos.table.progressValue", "done" to words.number(AdminAgentTodoRules.done(todo)),
                "total" to words.number(todo.rows("steps").size),
            ),
            words.date(todo.text("updatedAt")),
        ),
        leading = NessieRowLeading.Icon(NessieIconName.Checklist),
        accessory = NessieRowAccessory.Pill(
            session.adminText("agents.todos.status." + status), AdminAgentTodoRules.tone(status),
        ),
        onClick = {
            session.open("/admin/agents/" + segment(agentId) + "/todos/" + segment(todo.id) + "?tab=todos")
        },
    )
}

@Composable
private fun TemplateRow(session: AdminSession, agentId: String, template: JSONObject) {
    val words = session.agentWords
    val status = template.text("status")
    NessieListRow(
        template.text("name"),
        subtitle = agentJoined(
            session.adminText("agents.todos.table.templatePill"),
            AdminAgentTodoRules.visibility(session, template.text("visibility")),
            words.adminCount("agents.todos.table.stepCount", template.rows("steps").size),
            words.date(template.text("updatedAt")),
        ),
        leading = NessieRowLeading.Icon(NessieIconName.Copy),
        accessory = NessieRowAccessory.Pill(
            session.adminText("agents.todos.templateStatus." + status), AdminAgentTodoRules.tone(status),
        ),
        onClick = {
            session.open(
                "/admin/agents/" + segment(agentId) + "/todo-templates/" + segment(template.id) + "?tab=todos",
            )
        },
    )
}
