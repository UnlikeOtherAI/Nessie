package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private const val LONGEST_PURPOSE = 1000

/** Ready-made sub-agents, added with one press. */
@Composable
internal fun AdminAgentHelperTemplates(session: AdminSession, coordinator: String, added: () -> Unit) {
    val actions = rememberAdminAgentActions(session)
    val base = AdminAgentPath.agent(coordinator, "/specialists/templates")
    AdminAgentLoad(
        session, base, actions.version, failure = session.adminText("specialistTeams.templatesUnavailable"),
    ) { answer ->
        val data = answer.obj("data")
        val rows = if (data.optBoolean("canAdd")) data.rows("templates") else emptyList()
        if (rows.isNotEmpty()) NessieSection(title = session.adminText("specialistTeams.readyMade")) {
            for (row in rows) key(row.text("key")) {
                TemplateChoice(session, row, actions.busy) {
                    actions.run(row.text("key"), session.adminText("specialistTeams.templateAddFailed")) {
                        session.post(base + "/" + segment(row.text("key")))
                        actions.refresh()
                        added()
                    }
                }
            }
        }
    }
    AdminAgentProblem(actions)
}

@Composable
private fun TemplateChoice(session: AdminSession, template: JSONObject, busy: String?, add: () -> Unit) {
    val researcher = template.optBoolean("appCopy") && template.text("key") == "researcher"
    val name = if (researcher) session.adminText("specialistTeams.templates.researcher.name")
    else template.text("name")
    val about = if (researcher) session.adminText("specialistTeams.templates.researcher.description")
    else template.text("summary")
    val more = template.agentWhole("agentCount") - 1
    val existing = template.text("addedAgentId")
    val choose: () -> Unit = { if (existing.isEmpty()) add() else session.open("/admin/agents/" + segment(existing)) }
    NessieListRow(
        name,
        subtitle = agentJoined(
            about,
            if (more > 0) session.agentWords.adminCount("specialistTeams.readyMadeComesWith", more) else null,
            separator = "\n",
        ),
        meta = when {
            busy == template.text("key") -> session.adminText("specialistTeams.adding")
            existing.isEmpty() -> session.adminText("specialistTeams.addTemplate", "name" to name)
            else -> session.adminText("specialistTeams.openAdded")
        },
        leading = NessieRowLeading.Icon(if (existing.isEmpty()) NessieIconName.Plus else NessieIconName.Bot),
        accessory = if (existing.isEmpty()) null else NessieRowAccessory.Chevron, subtitleLines = 6,
        onClick = if (busy == null) choose else null,
    )
}

/** Adds a sub-agent: a ready-made one, or one the team already has. */
@Composable
internal fun AdminAgentHelperAdd(session: AdminSession, coordinator: String, changed: () -> Unit, close: () -> Unit) {
    val actions = rememberAdminAgentActions(session)
    val base = AdminAgentPath.agent(coordinator, "/specialists/")
    var chosen by remember { mutableStateOf("") }
    var purpose by remember { mutableStateOf("") }
    var attempted by remember { mutableStateOf(false) }
    AdminAgentHelperTemplates(session, coordinator) {
        changed()
        close()
    }
    NessieSectionHeader(session.adminText("specialistTeams.existingAgent"))
    AdminAgentLoad(
        session, base + "candidates", failure = session.adminText("specialistTeams.candidatesUnavailable"),
    ) { answer ->
        val agents = answer.obj("data").rows("agents")
        if (agents.isEmpty()) AdminAgentNote(session.adminText("specialistTeams.noCandidates"))
        else AdminAgentField(
            session.adminText("specialistTeams.specialist"), required = true,
            error = if (attempted && chosen.isEmpty()) session.adminText("specialistTeams.specialistRequired")
            else null,
        ) {
            NessieSelect(
                session.adminText("specialistTeams.chooseSpecialist"), chosen.ifEmpty { null }, { chosen = it },
                options = agents.map {
                    NessieOption(it.text("agentId"), it.text("name"), detail = it.text("model"))
                },
            )
        }
    }
    val missing = attempted && purpose.isBlank()
    PurposeField(
        session, purpose, if (missing) session.adminText("specialistTeams.purposeMissing") else null,
    ) { purpose = it }
    AdminAgentProblem(actions)
    AdminAgentButton(
        if (actions.busy == null) session.adminText("specialistTeams.addExisting")
        else session.adminText("specialistTeams.adding"),
        variant = NessieButtonVariant.Primary, busy = actions.busy != null,
    ) {
        attempted = true
        if (chosen.isNotEmpty() && purpose.isNotBlank()) {
            actions.run("add", session.adminText("specialistTeams.saveFailed")) {
                session.put(base + segment(chosen), agentBody("purpose" to purpose.trim(), "enabled" to true))
                changed()
                close()
            }
        }
    }
}

/** Changes what a sub-agent is for, and whether work goes to it. It saves as it changes. */
@Composable
internal fun AdminAgentHelperPurpose(session: AdminSession, edge: JSONObject, name: String, changed: () -> Unit) {
    val draft = remember { AdminAgentHelperDraft(session, edge, changed) }
    DisposableEffect(draft) { onDispose { draft.flush() } }
    NessieSection { NessieListRow(name, leading = NessieRowLeading.Icon(NessieIconName.Bot)) }
    PurposeField(
        session, draft.purpose,
        if (draft.purpose.isBlank()) session.adminText("specialistTeams.purposeRequired") else null,
    ) { draft.write(it) }
    NessieSection {
        NessieSwitchRow(session.adminText("specialistTeams.enabled"), draft.enabled, { draft.switch(it) })
    }
    when (draft.saving) {
        AdminAgentSaving.Idle -> Unit
        AdminAgentSaving.Saving -> AdminAgentLine(session.adminText("common.autosave.saving"))
        AdminAgentSaving.Saved -> AdminAgentLine(session.adminText("common.autosave.saved"))
        AdminAgentSaving.Failed -> AdminAgentNote(draft.problem, tone = NessieTone.Danger) {
            NessieButton(session.adminText("common.retry"), { draft.flush() }, size = NessieButtonSize.Compact)
        }
    }
}

@Composable
private fun PurposeField(session: AdminSession, words: String, problem: String?, write: (String) -> Unit) {
    AdminAgentField(
        session.adminText("specialistTeams.purpose"), required = true,
        help = session.adminText("specialistTeams.purposeHint"), error = problem,
    ) {
        NessieTextArea(
            words, { write(it.take(LONGEST_PURPOSE)) }, placeholder = "", minLines = 3, maxLines = 10,
            hasError = problem != null,
        )
    }
}

/** One relationship while somebody changes it: its words after a short rest, its switch at once. */
private class AdminAgentHelperDraft(
    private val session: AdminSession, edge: JSONObject, private val changed: () -> Unit,
) {
    private val path = AdminAgentPath.agent(edge.text("coordinatorAgentId"), "/specialists/") +
        segment(edge.text("specialistAgentId"))

    /** Outlives the sheet, so closing it still sends what was typed last. */
    private val scope = MainScope()
    var purpose by mutableStateOf(edge.text("purpose"))
        private set
    var enabled by mutableStateOf(edge.optBoolean("enabled"))
        private set
    var saving by mutableStateOf(AdminAgentSaving.Idle)
        private set
    var problem by mutableStateOf("")
        private set
    private var waiting: Job? = null
    private var unsaved = false
    private var sending = false

    fun write(words: String) {
        if (words == purpose) return
        purpose = words
        unsaved = true
        waiting?.cancel()
        waiting = scope.launch {
            delay(REST)
            flush()
        }
    }

    fun switch(on: Boolean) {
        enabled = on
        unsaved = true
        flush()
    }

    /** Words left empty keep the earlier ones, so nothing is saved until there are some. */
    fun flush() {
        if (sending || !unsaved || purpose.isBlank()) return
        sending = true
        scope.launch {
            try {
                while (unsaved && purpose.isNotBlank()) if (!send()) break
            } finally {
                sending = false
            }
        }
    }

    private suspend fun send(): Boolean {
        unsaved = false
        saving = AdminAgentSaving.Saving
        val body = agentBody("purpose" to purpose.trim(), "enabled" to enabled)
        return try {
            session.put(path, body)
            saving = AdminAgentSaving.Saved
            changed()
            true
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            problem = session.errorMessage(error, session.adminText("specialistTeams.saveFailed"))
            saving = AdminAgentSaving.Failed
            unsaved = true
            false
        }
    }

    private companion object {
        const val REST = 800L
    }
}
