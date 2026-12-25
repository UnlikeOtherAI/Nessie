package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import works.nessie.ui.*

/** Writes a to-do or a template, one step after another. */
@Composable
internal fun AdminAgentTodoEditor(
    session: AdminSession, agent: AdminAgentRecord, mode: AdminAgentTodoMode, hasHome: Boolean,
    /** Called each time a template being changed has been kept. */
    kept: () -> Unit = {},
    /** Closes the editor, with the to-do that was made when there is one to open. */
    done: (String?) -> Unit,
) {
    val draft = remember { AdminAgentTodoDraft(session, agent.id, mode, kept) }
    val actions = rememberAdminAgentActions(session)
    val chooses = draft.mode is AdminAgentTodoMode.New || draft.mode is AdminAgentTodoMode.Copy
    val given = draft.mode.source?.text("visibility") ?: "team"
    var asTemplate by remember { mutableStateOf(!chooses) }
    var chosen by remember { mutableStateOf(if (chooses && hasHome) "private" else given) }
    var attempted by remember { mutableStateOf(false) }

    val admin = session.viewer.isOwnerOrAdmin
    val personal = AdminAgentTodoRules(agent, emptyList()).personal
    val allowsTeam = given != "private" && !personal && (!asTemplate || admin)
    val visibility = if (allowsTeam) chosen else "private"
    val free = actions.busy == null
    DisposableEffect(draft) { onDispose { draft.flush() } }

    if (chooses) {
        // Whether this may be kept as a template at all.
        val keeps = admin || if (draft.mode is AdminAgentTodoMode.New) personal else given == "private"
        if (keeps) NessieSection {
            NessieSwitchRow(
                session.adminText("agents.todos.editor.saveAsTemplate"), asTemplate, { asTemplate = it },
                isBusy = !free,
            )
        }
        else if (draft.mode is AdminAgentTodoMode.New) AdminAgentLine(session.adminText("agents.todos.ownerOnly"))
    }
    if (!draft.editing) {
        Audience(session, if (hasHome && allowsTeam) chosen else null, visibility) { if (free) chosen = it }
    }
    val checks = attempted || draft.editing
    TodoField(
        session,
        if (asTemplate) session.adminText("agents.todos.editor.name")
        else session.adminText("agents.todos.editor.todoTitle"),
        draft.name, AdminAgentTodoRules.NAME, checks, free,
    ) { draft.rename(it) }
    if (asTemplate) TodoArea(
        session, session.adminText("agents.todos.editor.description"), draft.about,
        AdminAgentTodoRules.DESCRIPTION, required = false, checks = checks, enabled = free,
    ) { draft.describe(it) }
    Steps(session, draft, checks, free)
    if (draft.editing) return Progress(session, draft)

    AdminAgentProblem(actions)
    AdminAgentButton(
        when {
            !free -> session.adminText("agents.todos.editor.saving")
            asTemplate -> session.adminText("agents.todos.editor.saveTemplate")
            else -> session.adminText("agents.todos.editor.createTodo")
        },
        variant = NessieButtonVariant.Primary, busy = !free,
    ) {
        attempted = true
        if (draft.isValid) actions.run("create", session.adminText("agents.todos.editor.saveFailed")) {
            if (asTemplate) {
                val body = draft.template + mapOf("status" to "active", "visibility" to visibility)
                session.post(
                    AdminAgentPath.agent(agent.id, "/todo-templates"), agentBody(*body.toList().toTypedArray()),
                )
                done(null)
            } else {
                val body = draft.todo(visibility)
                val made = session.post(
                    AdminAgentPath.agent(agent.id, "/todos"), agentBody(*body.toList().toTypedArray()),
                )
                done(if (draft.mode is AdminAgentTodoMode.Copy) made.id else null)
            }
        }
    }
}

/** Who may see it. Nothing in `chosen` means there is nothing to choose. */
@Composable
private fun Audience(session: AdminSession, chosen: String?, visibility: String, choose: (String) -> Unit) {
    val label = session.adminText("agents.todos.visibility.label")
    if (chosen == null) {
        return NessieSection { NessieValueRow(label, AdminAgentTodoRules.visibility(session, visibility)) }
    }
    AdminAgentField(label) {
        NessieSegmentedControl(
            label, chosen, choose,
            options = listOf("private", "team").map {
                NessieOption(it, AdminAgentTodoRules.visibility(session, it))
            },
        )
    }
}

@Composable
private fun Steps(session: AdminSession, draft: AdminAgentTodoDraft, checks: Boolean, enabled: Boolean) {
    val words = session.agentWords
    val steps = draft.steps
    NessieSectionHeader(session.adminText("agents.todos.editor.orderedSteps"))
    AdminAgentLine(
        session.adminText(
            "agents.todos.editor.stepCount", "count" to words.number(steps.size),
            "max" to words.number(AdminAgentTodoRules.STEPS),
        ),
    )
    steps.forEachIndexed { index, step ->
        key(step.id) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                NessieSectionHeader(
                    session.adminText("agents.todos.editor.step", "number" to index + 1), Modifier.weight(1f),
                )
                if (steps.size > 1 && enabled) NessieMoreButton(listOf(stepMenu(session, draft, step, index)))
            }
            TodoField(
                session, session.adminText("agents.todos.editor.title"), step.title,
                AdminAgentTodoRules.STEP_TITLE, checks, enabled,
            ) { title -> draft.rewrite(step.id) { it.copy(title = title) } }
            TodoArea(
                session, session.adminText("agents.todos.editor.instructions"), step.words,
                AdminAgentTodoRules.STEP_WORDS, required = true, checks = checks, enabled = enabled,
            ) { text -> draft.rewrite(step.id) { it.copy(words = text) } }
        }
    }
    AdminAgentButton(
        session.adminText("agents.todos.editor.addStep"), icon = NessieIconName.Plus,
        enabled = enabled && steps.size < AdminAgentTodoRules.STEPS,
    ) { draft.add() }
}

private fun stepMenu(
    session: AdminSession, draft: AdminAgentTodoDraft, step: AdminAgentTodoStep, index: Int,
): List<NessieMenuItem> {
    val number = "number" to index + 1
    val up = NessieMenuItem(
        session.adminText("agents.todos.editor.moveStepUp", number), icon = NessieIconName.ArrowUp,
    ) { draft.move(step, -1) }
    val down = NessieMenuItem(
        session.adminText("agents.todos.editor.moveStepDown", number), icon = NessieIconName.ArrowDown,
    ) { draft.move(step, 1) }
    val remove = NessieMenuItem(
        session.adminText("agents.todos.editor.remove"), icon = NessieIconName.Trash, destructive = true,
    ) { draft.remove(step) }
    return listOfNotNull(
        up.takeIf { index > 0 }, down.takeIf { index + 1 < draft.steps.size }, remove,
    )
}

/** How much of the room is used, once it is running out. */
private fun counter(session: AdminSession, text: String, limit: Int): String? =
    if (text.length < limit * 0.8) null
    else session.adminText("agents.todos.editor.counter", "length" to text.length, "max" to limit)

@Composable
private fun TodoField(
    session: AdminSession, label: String, text: String, limit: Int, checks: Boolean, enabled: Boolean,
    write: (String) -> Unit,
) {
    val problem = if (checks && text.isBlank()) session.adminText("common.required") else null
    AdminAgentField(label, required = true, help = counter(session, text, limit), error = problem) {
        NessieTextField(
            text, { write(it.take(limit)) }, placeholder = "", hasError = problem != null, enabled = enabled,
        )
    }
}

@Composable
private fun TodoArea(
    session: AdminSession, label: String, text: String, limit: Int, required: Boolean, checks: Boolean,
    enabled: Boolean, write: (String) -> Unit,
) {
    val problem = if (required && checks && text.isBlank()) session.adminText("common.required") else null
    AdminAgentField(label, required = required, help = counter(session, text, limit), error = problem) {
        NessieTextArea(
            text, { write(it.take(limit)) }, placeholder = "", minLines = 3, maxLines = 12,
            hasError = problem != null, enabled = enabled,
        )
    }
}

@Composable
private fun Progress(session: AdminSession, draft: AdminAgentTodoDraft) {
    if (!draft.isValid) {
        return AdminAgentNote(session.adminText("agents.todos.editor.held"), tone = NessieTone.Warning)
    }
    if (draft.conflict) {
        return AdminAgentNote(session.adminText("common.autosave.conflict"), tone = NessieTone.Warning)
    }
    when (draft.saving) {
        AdminAgentTodoDraft.Saving.Idle -> AdminAgentLine(session.adminText("common.autosave.automatic"))
        AdminAgentTodoDraft.Saving.Saving -> AdminAgentLine(session.adminText("common.autosave.saving"))
        AdminAgentTodoDraft.Saving.Saved -> AdminAgentLine(session.adminText("common.autosave.saved"))
        AdminAgentTodoDraft.Saving.Failed ->
            AdminAgentNote(session.adminText("common.autosave.failed"), tone = NessieTone.Warning) {
                NessieButton(
                    session.adminText("common.autosave.retry"), { draft.flush() }, size = NessieButtonSize.Compact,
                )
            }
    }
}
