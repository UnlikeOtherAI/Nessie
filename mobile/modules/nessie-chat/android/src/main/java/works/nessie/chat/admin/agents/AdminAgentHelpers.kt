package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/** The sub-agent being changed, or nothing for one that is being added. */
private class AdminAgentHelperChange(val edge: JSONObject?, val name: String)

/** The agents this one hands work to, and one of its jobs when somebody picks it. */
@Composable
internal fun AdminAgentHelpers(session: AdminSession, agent: AdminAgentRecord) {
    val actions = rememberAdminAgentActions(session)
    var job by remember { mutableStateOf(session.query["job"].orEmpty()) }
    var editing by remember { mutableStateOf<AdminAgentHelperChange?>(null) }
    var removing by remember { mutableStateOf<JSONObject?>(null) }
    // The delivery manager has no team of its own to change, only the teams of the jobs it led.
    val jobOnly = agent.slug == "delivery-manager"
    val base = AdminAgentPath.agent(agent.id, "/specialists")
    val unavailable = session.adminText("specialistTeams.unavailable")

    val team: @Composable (String, String) -> Unit = { path, outcome ->
        AdminAgentLoad(session, path, actions.version, failure = unavailable) { answer ->
            AdminAgentStack {
                HelperTeam(
                    session, agent, answer.obj("data"), outcome, actions, job, onJob = { job = it },
                    edit = { editing = it }, remove = { removing = it },
                )
            }
        }
    }
    AdminAgentLine(session.adminText("specialistTeams.description"))
    when {
        job.isNotEmpty() -> AdminAgentLoad(
            session, AdminAgentPath.query("/api/v1/agents/outcome-jobs", "rootRunId" to job), actions.version,
            failure = unavailable,
        ) { answer ->
            val outcome = answer.rows("data").firstOrNull()?.id.orEmpty()
            when {
                outcome.isNotEmpty() ->
                    team("/api/v1/agents/outcome-jobs/" + segment(outcome) + "/graph", outcome)
                jobOnly -> AdminAgentNote(unavailable)
                else -> team(AdminAgentPath.query(base, "rootRunId" to job), "")
            }
        }
        jobOnly -> AdminAgentNote(session.adminText("specialistTeams.outcome.jobOnlyHint"))
        else -> team(base, "")
    }
    NessieSheet(
        if (editing?.edge == null) session.adminText("specialistTeams.addSpecialist")
        else session.adminText("specialistTeams.editRelationship"),
        editing != null, { editing = null }, size = NessieSheetSize.Large,
    ) {
        val change = editing
        val edge = change?.edge
        if (edge != null) AdminAgentHelperPurpose(session, edge, change.name) { actions.refresh() }
        else if (change != null) AdminAgentHelperAdd(session, agent.id, { actions.refresh() }) { editing = null }
    }
    val chosen = removing
    NessieConfirm(
        isPresented = chosen != null, title = session.adminText("specialistTeams.removeTitle"),
        message = session.adminText("specialistTeams.removeDescription"),
        confirmTitle = session.adminText("specialistTeams.remove"),
        cancelTitle = session.adminText("specialistTeams.cancel"),
        onConfirm = {
            if (chosen != null) actions.run("remove", session.adminText("specialistTeams.removeFailed")) {
                session.delete(
                    AdminAgentPath.agent(chosen.text("coordinatorAgentId"), "/specialists/") +
                        segment(chosen.text("specialistAgentId")),
                )
                actions.refresh()
            }
        },
        onDismiss = { removing = null },
    )
}

@Composable
private fun HelperTeam(
    session: AdminSession, agent: AdminAgentRecord, graph: JSONObject, outcome: String,
    actions: AdminAgentActions, job: String, onJob: (String) -> Unit, edit: (AdminAgentHelperChange) -> Unit,
    remove: (JSONObject) -> Unit,
) {
    val inJob = graph.text("rootRunId").isNotEmpty()
    val jobs = graph.rows("jobs")
    if (jobs.isNotEmpty()) AdminAgentField(session.adminText("specialistTeams.show")) {
        NessieSelect(
            session.adminText("specialistTeams.show"), job, onJob,
            options = listOf(NessieOption("", session.adminText("specialistTeams.savedStructure"))) + jobs.map {
                NessieOption(
                    it.text("rootRunId"), session.agentWords.date(it.text("createdAt")),
                    detail = adminAgentRunState(session, it.text("status")),
                )
            },
        )
    }
    AdminAgentProblem(actions)
    // The card of a job draws its own team.
    if (outcome.isEmpty() && (inJob || graph.rows("edges").isNotEmpty())) {
        val card = remember(session, graph) { ConversationCard(session.page, JSONObject(), "", "") {} }
        NessiePageMargin { AdminAgentStack { CardTeamDiagram(card, graph) } }
    }
    if (graph.optBoolean("truncated")) AdminAgentLine(session.adminText("specialistTeams.truncated"))
    Relationships(session, agent, graph, actions, edit, remove)
    if (inJob) AdminAgentHelperJob(session, graph, outcome) { actions.refresh() }
}

@Composable
private fun Relationships(
    session: AdminSession, agent: AdminAgentRecord, graph: JSONObject, actions: AdminAgentActions,
    edit: (AdminAgentHelperChange) -> Unit, remove: (JSONObject) -> Unit,
) {
    val saved = graph.rows("edges").filterNot { it.optBoolean("temporary") }
    val editable = graph.optBoolean("canEdit")
    val add = { edit(AdminAgentHelperChange(null, "")) }
    if (saved.isEmpty()) {
        AdminAgentNote(session.adminText("specialistTeams.empty"))
        if (editable && graph.text("rootRunId").isEmpty()) {
            AdminAgentHelperTemplates(session, agent.id) { actions.refresh() }
            AdminAgentButton(
                session.adminText("specialistTeams.useExisting"), icon = NessieIconName.Plus, onClick = add,
            )
        }
    } else {
        if (editable) AdminAgentButton(
            session.adminText("specialistTeams.addSpecialist"), icon = NessieIconName.Plus, onClick = add,
        )
        NessieSection {
            for (edge in saved) key(edge.id) { Relationship(session, agent, edge, graph, edit, remove) }
        }
    }
    if (graph.rows("jobs").isNotEmpty()) NessieSection {
        NessieListRow(
            session.adminText("specialistTeams.temporaryHistory"),
            leading = NessieRowLeading.Icon(NessieIconName.History), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/admin/agents/" + segment(agent.id) + "?tab=activity") },
        )
    }
}

@Composable
private fun Relationship(
    session: AdminSession, agent: AdminAgentRecord, edge: JSONObject, graph: JSONObject,
    edit: (AdminAgentHelperChange) -> Unit, remove: (JSONObject) -> Unit,
) {
    val nodes = graph.rows("nodes")
    val source = nodes.firstOrNull { it.text("agentId") == edge.text("coordinatorAgentId") } ?: return
    val target = nodes.firstOrNull { it.text("agentId") == edge.text("specialistAgentId") } ?: return
    val visit: (JSONObject) -> Unit = {
        session.open("/admin/agents/" + segment(it.text("agentId")) + "?tab=sub-agents")
    }
    val change = NessieMenuItem(session.adminText("specialistTeams.edit"), icon = NessieIconName.Pencil) {
        edit(AdminAgentHelperChange(edge, target.text("name")))
    }
    val drop = NessieMenuItem(
        session.adminText("specialistTeams.remove"), icon = NessieIconName.Trash, destructive = true,
    ) { remove(edge) }
    val items = listOfNotNull(
        if (source.text("agentId") == agent.id) null
        else NessieMenuItem(source.text("name"), icon = NessieIconName.Bot) { visit(source) },
        change.takeIf { edge.optBoolean("canEdit") }, drop.takeIf { edge.optBoolean("canRemove") },
    )
    Row(verticalAlignment = Alignment.CenterVertically) {
        NessieListRow(
            source.text("name") + " → " + target.text("name"), Modifier.weight(1f),
            subtitle = edge.text("purpose"),
            meta = agentJoined(helperModel(session, target), helperState(session, edge, target, graph)),
            leading = NessieRowLeading.Icon(NessieIconName.Bot), accessory = NessieRowAccessory.Chevron,
            subtitleLines = 6, onClick = { visit(target) },
        )
        if (items.isNotEmpty()) NessieMoreButton(listOf(items))
    }
}

private fun helperModel(session: AdminSession, node: JSONObject): String {
    val tier = node.text("modelTier")
    if (tier.isEmpty()) {
        return node.text("model").ifEmpty { session.adminText("specialistTeams.deploymentModel") }
    }
    return session.adminText(
        "specialistTeams.level", "level" to session.adminText("modelTiers.tiers." + tier + ".name"),
    )
}

private fun helperState(session: AdminSession, edge: JSONObject, node: JSONObject, graph: JSONObject): String? {
    val id = node.text("agentId")
    return when {
        !edge.optBoolean("enabled") -> session.adminText("specialistTeams.disabled")
        graph.rows("assignments").any { it.text("agentId") == id } ->
            session.adminText("specialistTeams.inSelectedJob")
        node.text("status") == "idle" -> null
        else -> AdminAgentRecord(node).status(session)
    }
}

/** How a run stands, as a sentence. */
internal fun adminAgentRunState(session: AdminSession, status: String): String = when (status) {
    "cancelled" -> session.adminText("statusSentences.run.cancelled.sentence")
    "completed" -> session.adminText("statusSentences.run.completed.sentence")
    "failed" -> session.adminText("statusSentences.run.failed.sentence")
    "pending" -> session.adminText("statusSentences.run.pending.sentence")
    "running" -> session.adminText("statusSentences.run.running.sentence")
    "waiting_approval" -> session.adminText("statusSentences.run.waiting_approval.sentence")
    "waiting_input" -> session.adminText("statusSentences.run.waiting_input.sentence")
    else -> session.adminText("statusSentences.unknown.label")
}
