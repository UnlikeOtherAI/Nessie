package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import kotlin.math.roundToInt
import org.json.JSONObject
import works.nessie.ui.*

private enum class TemplatePanel { Copy, Edit, Schedule }

/** A reusable checklist: starting from it, changing it, and running it on a schedule. */
@Composable
internal fun AdminAgentTemplateView(
    session: AdminSession, template: JSONObject, rules: AdminAgentTodoRules, actions: AdminAgentActions,
) {
    var panel by remember { mutableStateOf<TemplatePanel?>(null) }
    val admin = session.viewer.isOwnerOrAdmin
    val status = template.text("status")
    val free = actions.busy == null
    TemplateOverview(session, template)
    AdminAgentButton(
        session.adminText("agents.todos.detail.createFromTemplate"), icon = NessieIconName.Plus,
        variant = NessieButtonVariant.Primary, enabled = status == "active" && free,
    ) { panel = TemplatePanel.Copy }
    if (template.text("visibility") == "private" || admin) {
        AdminAgentButton(
            session.adminText("agents.todos.templates.edit"), icon = NessieIconName.Pencil, enabled = free,
        ) { panel = TemplatePanel.Edit }
        if (status != "archived") AdminAgentButton(
            session.adminText("agents.todos.templates.archive"), icon = NessieIconName.Archive, destructive = true,
            busy = actions.busy == "archive", enabled = free,
        ) {
            actions.run("archive", session.adminText("agents.todos.archiveFailed")) {
                session.post(
                    AdminAgentPath.agent(rules.agent.id, "/todo-templates/") + segment(template.id) + "/archive",
                )
                actions.refresh()
            }
        }
    } else {
        AdminAgentLine(session.adminText("agents.todos.ownerOnly"))
    }
    AdminAgentProblem(actions)
    if (admin && status == "active" && (!rules.agent.builtIn || rules.agent.isAssistant)) {
        TemplateSchedule(session, template, rules.agent.id, actions.version) { panel = TemplatePanel.Schedule }
    }
    NessieSection(title = session.adminText("agents.todos.editor.orderedSteps")) {
        template.rows("steps").forEachIndexed { index, step ->
            key(index) {
                NessieListRow(
                    "${index + 1}. " + step.text("title"), subtitle = step.text("instructions"), titleLines = 4,
                    subtitleLines = 40,
                )
            }
        }
    }
    NessieSheet(
        when (panel) {
            TemplatePanel.Edit -> session.adminText("agents.todos.editor.editTitle")
            TemplatePanel.Schedule -> session.adminText("agents.todos.repeatSchedule")
            else -> session.adminText("agents.todos.editor.todoDialogTitle")
        },
        panel != null, { panel = null },
        size = if (panel == TemplatePanel.Schedule) NessieSheetSize.Medium else NessieSheetSize.Large,
    ) {
        when (panel) {
            TemplatePanel.Copy -> AdminAgentTodoEditor(
                session, rules.agent, AdminAgentTodoMode.Copy(template), rules.hasHome,
            ) { made ->
                panel = null
                if (made != null) session.open(
                    "/admin/agents/" + segment(rules.agent.id) + "/todos/" + segment(made) + "?tab=todos",
                )
            }
            TemplatePanel.Edit -> AdminAgentTodoEditor(
                session, rules.agent, AdminAgentTodoMode.Edit(template), rules.hasHome,
                kept = { actions.refresh() },
            ) { panel = null }
            TemplatePanel.Schedule ->
                RepeatTemplate(session, rules.agent.id, template, rules.rooms(template.text("visibility"))) {
                    panel = null
                    actions.refresh()
                }
            null -> Unit
        }
    }
}

@Composable
private fun TemplateOverview(session: AdminSession, template: JSONObject) {
    if (template.text("status") != "draft" || template.text("authorType") != "agent") {
        TemplateSummary(session, template, null)
        return
    }
    val agentId = template.text("agentId")
    val path = "/api/v1/workflows/approvals?agentId=" + segment(agentId) +
        "&todoTemplateId=" + segment(template.id) + "&limit=1"
    AdminAgentLoad(session, path) { answer ->
        TemplateSummary(session, template, templateProposalStatus(answer.rows("data"), template))
    }
}

internal fun templateProposalStatus(rows: List<JSONObject>, template: JSONObject): String? {
    val version = template.optInt("version")
    if (version <= 0 || template.text("status") != "draft" || template.text("authorType") != "agent") return null
    return rows.firstOrNull {
        val context = it.obj("context")
        it.text("action") == "agent.todo_template.publish" && it.text("agentId") == template.text("agentId") &&
            context.text("templateId") == template.id && context.opt("version") == template.opt("version")
    }?.text("status")
}

@Composable
private fun TemplateSummary(session: AdminSession, template: JSONObject, proposal: String?) {
    val status = template.text("status")
    NessieSection {
        NessieListRow(
            session.agentWords.adminCount("agents.todos.templates.stepCount", template.rows("steps").size),
            subtitle = agentJoined(
                AdminAgentTodoRules.visibility(session, template.text("visibility")),
                template.text("description"),
                if (template.text("authorType") == "agent") {
                    session.adminText("agents.todos.templates.proposedByAgent")
                } else null,
                when (proposal) {
                    "rejected" -> session.adminText("agents.todos.templates.rejected")
                    "pending" -> session.adminText("agents.todos.templates.awaitingApproval")
                    else -> null
                },
                separator = "\n",
            ),
            leading = NessieRowLeading.Icon(NessieIconName.Copy),
            accessory = NessieRowAccessory.Pill(
                session.adminText("agents.todos.templateStatus." + status), AdminAgentTodoRules.tone(status),
            ),
            subtitleLines = 12,
        )
    }
}

/** The schedule a template already runs on, or the way to give it one. */
@Composable
private fun TemplateSchedule(
    session: AdminSession, template: JSONObject, agentId: String, version: Int, add: () -> Unit,
) {
    AdminAgentLoad(
        session, "/api/v1/workflows/agents/" + segment(agentId) + "/triggers?state=live", version,
        failure = session.adminText("agents.todos.detail.loadFailed"),
    ) { answer ->
        val trigger = answer.rows("data").firstOrNull { it.obj("config").text("todoTemplateId") == template.id }
        if (trigger == null) {
            AdminAgentButton(
                session.adminText("agents.todos.repeatSchedule"), icon = NessieIconName.CalendarClock, onClick = add,
            )
        } else {
            val state = TriggerFacts.state(trigger, session.page.triggerSpeech()).label
            val broken = trigger.text("status") in setOf("error", "needs_reauthorization")
            val name = trigger.text("name").ifEmpty { session.adminText("agents.todos.schedule") }
            NessieSection {
                NessieListRow(
                    if (broken) session.adminText("agents.todos.scheduleNeedsRepair", "status" to state)
                    else session.adminText("agents.todos.scheduleRepeats", "name" to name, "status" to state),
                    leading = NessieRowLeading.Icon(
                        NessieIconName.CalendarClock, if (broken) NessieTone.Warning else NessieTone.Neutral,
                    ),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open("/admin/automations/triggers/" + segment(trigger.id)) },
                )
            }
        }
    }
}

/** Runs a template again every so many hours. */
@Composable
private fun RepeatTemplate(
    session: AdminSession, agentId: String, template: JSONObject, rooms: List<JSONObject>, close: () -> Unit,
) {
    val actions = rememberAdminAgentActions(session)
    var room by remember { mutableStateOf("") }
    var hours by remember { mutableStateOf("24") }
    val failure = session.adminText("agents.todos.scheduleCreateFailed")
    val target = rooms.firstOrNull { it.id == room } ?: rooms.firstOrNull()
        ?: return AdminAgentNote(session.adminText("agents.todos.instances.noChannel"))
    val label = session.adminText("agents.todos.scheduleChannel")
    AdminAgentField(label) {
        NessieSelect(
            label, target.id, { room = it }, options = rooms.map { NessieOption(it.id, it.text("label")) },
        )
    }
    AdminAgentField(session.adminText("agents.todos.scheduleEveryHours"), required = true) {
        NessieTextField(
            hours, { hours = it }, placeholder = "24",
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
        )
    }
    AdminAgentProblem(actions)
    AdminAgentButton(
        if (actions.busy == null) session.adminText("agents.todos.createSchedule")
        else session.adminText("agents.todos.scheduling"),
        variant = NessieButtonVariant.Primary, busy = actions.busy != null,
    ) {
        val body = repeating(session, template, target.id, hours)
        if (body == null) actions.fail("create", failure)
        else actions.run("create", failure) {
            session.post("/api/v1/workflows/agents/" + segment(agentId) + "/triggers", body)
            close()
        }
    }
}

/** What the schedule is written as, or null when the hours are not an amount of time. */
private fun repeating(session: AdminSession, template: JSONObject, channel: String, hours: String): JSONObject? {
    // A decimal keyboard writes the reader's own separator.
    val amount = hours.trim().replace(',', '.').toDoubleOrNull() ?: return null
    if (!(amount > 0 && amount < 100_000)) return null
    val minutes = (amount * 60).roundToInt()
    if (minutes < 1) return null
    val whole = amount == amount.toInt().toDouble()
    return agentBody(
        "type" to "interval", "targetChannelId" to channel,
        "name" to session.agentWords.adminCount(
            "agents.todos.scheduledTriggerName", if (whole) amount.toInt() else 2,
            "count" to session.agentWords.number(amount),
        ),
        "description" to session.adminText("agents.todos.scheduledTriggerDescription"),
        "config" to mapOf("interval_minutes" to minutes, "todoTemplateId" to template.id),
    )
}
