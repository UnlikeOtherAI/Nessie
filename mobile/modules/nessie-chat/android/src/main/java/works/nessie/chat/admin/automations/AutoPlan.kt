package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import works.nessie.ui.NessieTone

/** Workflows of the version 2 engine: the team's own, and what one ticket waits for (`WorkflowV2.tsx`). */
@Composable
internal fun AutoPlan(session: AdminSession) {
    val model = remember(session.page.route.owner) { AutoPlanModel(session) }
    var binding by remember { mutableStateOf(false) }
    LaunchedEffect(model) { model.begin() }
    val title = session.adminText("workflows.workflows")
    val close = { binding = false }
    val sheet = if (!binding) null else {
        AutoSheet(session.adminText("workflows.v2.bind"), close = close) { AutoPlanBinding(session, model, close) }
    }
    val tail: AutoLines.() -> Unit = { planTail(model) { binding = true } }
    val advanced = model.advanced
    when {
        model.busy || model.canManage == null -> AutoScreen(session, title, sheet) { planWaiting(model) }
        model.isTicket && model.plan == null -> AutoScreen(session, title, sheet) { planHead(model) }
        advanced != null && model.pinned == null && model.canManage == true -> AutoScreen(session, title, sheet) {
            planHead(model)
            field("advanced-json", adminText("workflows.advancedJson"), advanced, area = true, limit = 200_000,
                verbatim = true) { model.editAdvanced(it) }
            tail()
        }
        else -> key(planCanvas(model)) {
            AutoPlanDiagram(session, model, sheet, head = { planHead(model) }, tail = tail)
        }
    }
}

/** Another workflow, ticket or run is another canvas, with nothing chosen on it. */
private fun planCanvas(model: AutoPlanModel): String {
    if (model.isTicket) return (if (model.units == null) "" else "units") + model.ticket
    return model.pinned?.id ?: model.draft.id.ifEmpty { model.starter }
}

private fun AutoLines.planNote(model: AutoPlanModel) {
    if (model.message.isNotEmpty()) notice("message", model.message)
    else if (!model.busy && model.needsSaveForPublication) {
        notice("message", adminText("workflows.editorV2.saveBeforePublish"))
    }
}

private fun AutoLines.planWaiting(model: AutoPlanModel) {
    planNote(model)
    if (model.busy || model.message.isEmpty()) return loading("loading")
    button("retry", adminText("common.retry")) { model.initialise() }
}

private fun AutoLines.planHead(model: AutoPlanModel) {
    planNote(model)
    if (model.canManage == true) {
        tabs("view", model.mode, listOf("team", "ticket").map { id ->
            AutoChoice(id, model.starters.kindWord(id)) { model.chooseMode(id) }
        })
    } else {
        notice("read-only", adminText("workflows.editorV2.readOnly"))
    }
    if (model.isTicket) planTicket(model) else planTeam(model)
    if (model.isTicket && model.plan == null || model.canManage != true || model.pinned != null) return
    button("save", adminText("workflows.v2.save"), primary = true) { model.save() }
    toggle("advanced", adminText("workflows.advancedJson"), model.advanced != null) {
        val shown = if (model.isTicket) model.plan ?: AutoValue.NULL else model.graph
        model.editAdvanced(if (model.advanced == null) shown.pretty() else null)
    }
}

// MARK: A ticket

private fun AutoLines.planTicket(model: AutoPlanModel) {
    field("ticket", adminText("workflows.v2.ticket"), model.ticket, verbatim = true) { model.chooseTicket(it) }
    button("load", adminText("workflows.v2.load"), disabled = model.ticket.isEmpty()) { model.loadPlan() }
    val plan = model.plan
    if (plan == null || model.advanced != null) return
    toggle("units", adminText("workflows.v2.units"), model.showsUnits) { model.showsUnits = !model.showsUnits }
    if (model.canManage == true) {
        select("revision", adminText("workflows.v2.revisionId"), plan["revisionId"].text,
            listOf("" to adminText("workflows.v2.publish")) + model.revisions) { model.loadRevision(it) }
    }
}

// MARK: The team

private fun AutoLines.planTeam(model: AutoPlanModel) {
    val ours = model.workflows.map { workflow ->
        val ill = workflow["revisions"].items.any { revision ->
            revision["installations"].items.any { it["healthIssue"].text.isNotEmpty() }
        }
        workflow.id to workflow["name"].text + if (ill) " ⚠" else ""
    }
    val published = model.published
    val version = published?.let { "v" + it["version"].count }
    select("workflow", adminText("workflows.workflows"), model.draft.id.ifEmpty { model.starter },
        ours + AutoPlanStarters.ALL.map { it to model.starters.word(it) }) { model.chooseWorkflow(it) }
    field("name", adminText("workflows.workflowName"), model.draft.name,
        detail = version ?: adminText("workflows.draft"), disabled = model.pinned != null) { model.rename(it) }
    if (model.pinned != null) return
    if (model.draft.id.isNotEmpty()) {
        button("publish", adminText("workflows.v2.publish"), disabled = !model.canPublish) { model.publish() }
    }
    if (published == null) return
    button("install", adminText("workflows.install")) { model.install() }
    val installations = published["installations"].items
    if (installations.isEmpty()) return
    val named = installations.mapIndexed { index, row ->
        row.id to Auto.joined(
            model.workflow?.get("name")?.text, version,
            adminText("workflows.editorV2.installation", "number" to index + 1),
            if (row["revokedAt"].text.isEmpty()) null else adminText("workflows.editorV2.revoked"))
    }
    select("installation", adminText("workflows.installations"), model.installation, named) {
        model.chooseInstallation(it)
    }
}

// MARK: Runs

private fun AutoLines.planTail(model: AutoPlanModel, bind: () -> Unit) {
    if (model.isTicket || model.installation.isEmpty()) return
    val issue = model.issue
    if (issue != null) {
        notice("issue", if (issue == "destination") adminText("workflows.editorV2.destinationHealth")
            else adminText("workflows.editorV2.authHealth"), NessieTone.Danger)
    }
    val run = model.pinned
    val manual = model.graph["nodes"].items.any { it["trigger"]["kind"].text == "manual" }
    if (run == null && manual) button("run", adminText("workflows.run")) { model.start() }
    button("accept", adminText("workflows.v2.accept")) { model.grant(true) }
    button("revoke", adminText("workflows.v2.revoke"), danger = true) { model.grant(false) }
    if (run == null) button("binding", adminText("workflows.v2.bind"), run = bind)
    field("run-id", adminText("workflows.v2.runId"), model.runId, disabled = run != null, verbatim = true) {
        model.chooseRun(it)
    }
    button("refresh", adminText("workflows.v2.refresh"), disabled = model.runId.isEmpty()) { model.readRun() }
    if (run != null) planControls(model, run)
}

private fun AutoLines.planHint(run: AutoValue): String? = when (run["status"].text) {
    "paused" -> if (run["cursor"]["incident"]["recovery"].text == "reauthorize") {
        adminText("workflows.editorV2.authHealth")
    } else {
        adminText("workflows.v2.pausedHint")
    }
    "reconciling" -> adminText("workflows.editorV2.recover")
    "failed" -> adminText("workflows.editorV2.retryHint")
    else -> null
}

private fun AutoLines.planControls(model: AutoPlanModel, run: AutoValue) {
    val status = run["status"].text
    row("run-status", model.starters.kindWord(status), planHint(run))
    button("close-run", adminText("workflows.v2.closeRun")) { model.closeRun() }
    for ((command, states) in AutoPlanModel.CONTROLS) {
        if (status !in states) continue
        button(command, model.starters.kindWord(command), danger = command == "workflow_cancel") {
            model.control(command)
        }
    }
    if (!run.acceptsWorkflowDecisions) return
    for ((id, result) in run["results"].fields.toSortedMap()) {
        val question = run["questions"][id].text
        val outcome = result["outcome"].text
        val asks = outcome in listOf("human_approval", "approval_requested", "hold")
        if (question.isEmpty() || result["state"].text != "waiting" || !asks) continue
        row("question-$id", question)
        button("approved-$id", adminText("workflows.v2.approved")) { model.decide(id, "approved") }
        if (outcome != "hold") {
            button("changes-$id", adminText("workflows.v2.changes")) { model.decide(id, "changes") }
        }
    }
}

// MARK: Binding

private const val PROJECTS = "/api/v1/tasks/projects"

/** Which project, board and kind of ticket an installation works for. */
@Composable
private fun AutoPlanBinding(session: AdminSession, model: AutoPlanModel, close: () -> Unit) {
    val projects = remember { AutoQuery() }
    val boards = remember { AutoQuery() }
    val types = remember { AutoQuery() }
    var raw by remember { mutableStateOf(false) }
    val selector = AutoValue.parse(model.binding)?.takeIf { it.isObject }
    val project = selector?.get("projectId")?.text.orEmpty()
    val board = selector?.get("boardId")?.text.orEmpty()
    val boardsPath = if (project.isEmpty()) null else PROJECTS + "/" + segment(project) + "/boards"
    val typesPath = if (boardsPath == null || board.isEmpty()) null else {
        boardsPath + "/" + segment(board) + "/types"
    }
    AutoLoad { projects.load(session, PROJECTS) }
    AutoLoad(boardsPath) { boards.load(session, boardsPath) }
    AutoLoad(typesPath) { types.load(session, typesPath) }
    val patch = { change: AutoPatch ->
        model.binding = AutoPlanGraph.compact((selector ?: autoObject()).patched(change))
    }
    AutoItems(session.autoLines {
        toggle("raw", adminText("workflows.advancedJson"), raw) { raw = !raw }
        if (raw) {
            field("binding", adminText("workflows.v2.bind"), model.binding, area = true, verbatim = true,
                error = if (selector == null) adminText("workflows.invalidJson") else null) { model.binding = it }
        } else if (selector != null) {
            val projectWord = adminText("workflows.editorV2.project")
            select("project", projectWord, project,
                listOf("" to projectWord) + projects.rows(PROJECTS).map { it.id to it["name"].text }) {
                patch(mapOf("projectId" to Auto.filled(it), "boardId" to null, "ticketType" to null))
            }
            if (project.isNotEmpty()) {
                val boardWord = adminText("workflows.editorV2.board")
                select("board", boardWord, board, listOf("" to boardWord) +
                    boards.rows(boardsPath).map { it.id to session.page.projBoardName(it.json) }) {
                    patch(mapOf("boardId" to Auto.filled(it), "ticketType" to null))
                }
            }
            if (project.isNotEmpty() && board.isNotEmpty()) {
                val typeWord = adminText("workflows.editorV2.workType")
                val listed = types.value(typesPath)?.get("types")?.items.orEmpty()
                select("type", typeWord, selector["ticketType"].text,
                    listOf("" to typeWord) + listed.map { it.id to it["name"].text }) {
                    patch(mapOf("ticketType" to Auto.filled(it)))
                }
            }
        }
        button("bind", adminText("workflows.v2.bind"), primary = true, disabled = selector == null) {
            close()
            model.bind()
        }
    })
}
