package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private class AdminAgentHelperRun(val agentId: String, val runId: String, val name: String)

private val unfinished = setOf("running", "pending", "waiting_approval", "waiting_input")

/** One job an agent led: who did what, the outcome it works towards, and the way to stop it. */
@Composable
internal fun AdminAgentHelperJob(
    session: AdminSession, graph: JSONObject,
    /** The outcome the job works towards, or empty. */
    outcome: String,
    reload: () -> Unit,
) {
    val root = graph.text("rootRunId")
    val actions = rememberAdminAgentActions(session)
    var asked by remember(root) { mutableStateOf(false) }
    var run by remember { mutableStateOf<AdminAgentHelperRun?>(null) }
    val assignments = graph.rows("assignments")
    if (assignments.isNotEmpty()) NessieSection {
        assignments.forEachIndexed { index, row ->
            key(index) { Assignment(session, graph, row, index + 1) { run = it } }
        }
    }
    if (outcome.isNotEmpty()) {
        val card = remember(session, outcome) {
            val metadata = JSONObject().put("outcomeJobId", outcome)
            ConversationCard(session.page, JSONObject().put("metadata", metadata), "", "", reload)
        }
        NessiePageMargin { CardOutcome(card) }
    }
    val status = graph.rows("jobs").firstOrNull { it.text("rootRunId") == root }?.text("status")
    if (status in unfinished) {
        val waits = asked || actions.busy != null
        AdminAgentButton(
            if (waits) session.adminText("specialistTeams.stopRequested")
            else session.adminText("specialistTeams.stopJob"),
            icon = NessieIconName.Stop, destructive = true, busy = actions.busy != null, enabled = !waits,
        ) {
            actions.run("stop", session.adminText("specialistTeams.stopFailed")) {
                session.post("/api/v1/agents/runs/" + segment(root) + "/cancel")
                asked = true
                reload()
            }
        }
        AdminAgentLine(session.adminText("specialistTeams.stopHint"), role = NessieTextRole.Caption)
    }
    AdminAgentProblem(actions)
    NessieSheet(
        session.adminText("specialistTeams.runFor", "name" to run?.name.orEmpty()), run != null, { run = null },
        size = NessieSheetSize.Large,
    ) { run?.let { AdminAgentRunDetails(session, it.agentId, it.runId) } }
}

@Composable
private fun Assignment(
    session: AdminSession, graph: JSONObject, row: JSONObject, number: Int, open: (AdminAgentHelperRun) -> Unit,
) {
    val nodes = graph.rows("nodes")
    val target = nodes.firstOrNull { it.text("agentId") == row.text("agentId") } ?: return
    val parent = nodes.firstOrNull { it.text("agentId") == row.text("coordinatorAgentId") } ?: return
    val runId = row.text("runId")
    val worker = row.agentHolds("worker")
    val task = row.obj("worker").text("task").ifEmpty {
        session.adminText("specialistTeams.assignment", "number" to session.agentWords.number(number))
    }
    NessieListRow(
        if (worker) parent.text("name") else parent.text("name") + " → " + target.text("name"),
        subtitle = agentJoined(
            task,
            if (worker || target.optBoolean("temporary")) session.adminText("specialistTeams.temporary") else null,
            if (runId.isEmpty()) null else session.adminText("specialistTeams.runDetails"),
        ),
        meta = assignmentState(session, row), leading = NessieRowLeading.Icon(NessieIconName.Bot),
        accessory = if (runId.isEmpty()) null else NessieRowAccessory.Chevron, subtitleLines = 4,
        onClick = if (runId.isEmpty()) null
        else ({ open(AdminAgentHelperRun(target.text("agentId"), runId, target.text("name"))) }),
    )
}

private fun assignmentState(session: AdminSession, row: JSONObject): String =
    when (row.obj("worker").text("resultState")) {
        "complete" -> session.adminText("specialistTeams.workerOutcome.complete")
        "partial" -> session.adminText("specialistTeams.workerOutcome.partial")
        "blocked" -> session.adminText("specialistTeams.workerOutcome.blocked")
        "waiting" -> session.adminText("specialistTeams.workerOutcome.waiting")
        "needs_capability" -> session.adminText("specialistTeams.workerOutcome.needs_capability")
        else -> when (row.text("status")) {
            "queued" -> session.adminText("specialistTeams.jobStatus.queued")
            "working" -> session.adminText("specialistTeams.jobStatus.working")
            "awaiting_input" -> session.adminText("specialistTeams.jobStatus.awaiting_input")
            "completed" -> session.adminText("specialistTeams.jobStatus.completed")
            "failed" -> session.adminText("specialistTeams.jobStatus.failed")
            "cancelled" -> session.adminText("specialistTeams.jobStatus.cancelled")
            else -> adminAgentRunState(session, row.text("status"))
        }
    }
