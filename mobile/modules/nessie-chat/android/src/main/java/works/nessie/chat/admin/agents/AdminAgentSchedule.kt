package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private const val RUNNING_REST = 3_000L
private const val IDLE_REST = 30_000L

private fun workflowPath(agentId: String): String = "/api/v1/workflows/agents/" + segment(agentId)

/**
 * What wakes an agent: clocks, events, webhooks and people, and the one-off runs that are over.
 * Triggers are made and changed on their own pages in Automations.
 */
@Composable
internal fun AdminAgentSchedule(session: AdminSession, agent: AdminAgentRecord) {
    var managed by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf(false) }
    AdminAgentLoad(session, workflowPath(agent.id) + "/managed-run-sources", quiet = true) { answer ->
        val sources = answer.rows("data")
        LaunchedEffect(sources.size) { managed = sources.isNotEmpty() }
        if (sources.isNotEmpty()) NessieSection(title = session.adminText("triggers.managedSource.title")) {
            sources.forEachIndexed { index, source ->
                key(index) {
                    NessieListRow(
                        managedSource(session, source.text("kind")),
                        leading = NessieRowLeading.Icon(NessieIconName.Zap), accessory = NessieRowAccessory.Chevron,
                        onClick = { session.follow(source.text("href")) },
                    )
                }
            }
        }
    }
    if (agent.builtIn) return
    if (refused) return WeeklyTasks(session, agent, managed)
    // Somebody else's agent does not say what wakes it, except for what this person owns in it.
    val asks = !session.viewer.isOwnerOrAdmin && !agent.isAssistant
    AgentTriggers(session, agent, managed, onRefused = if (asks) ({ refused = true }) else null)
}

private fun managedSource(session: AdminSession, kind: String): String = when (kind) {
    "crmWatch" -> session.adminText("commsCrm.watch.open")
    "ownerSms" -> session.adminText("sms.numberMyPersonal")
    "guestBooking" -> session.adminText("triggers.managedSource.guestBooking")
    else -> session.adminText("agents.email.openMailbox")
}

@Composable
private fun AgentTriggers(
    session: AdminSession, agent: AdminAgentRecord, managed: Boolean, onRefused: (() -> Unit)?,
) {
    val actions = rememberAdminAgentActions(session)
    val base = workflowPath(agent.id)
    var triggers by remember { mutableStateOf<List<JSONObject>?>(null) }
    var clients by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var activity by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var problem by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    val presented = LocalPagePresented.current
    LaunchedEffect(attempt, actions.version) {
        problem = null
        try {
            val rows = session.envelope("$base/triggers?state=live").rows("data")
            clients = if (session.viewer.isOwnerOrAdmin && !agent.isAssistant) {
                session.envelope("$base/trigger-sources").rows("data")
            } else emptyList()
            triggers = rows
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            if (onRefused != null && error.agentStatus in setOf(403, 404)) onRefused()
            else if (triggers == null) {
                problem = session.errorMessage(error, session.adminText("triggers.emailReceived.loadError"))
            }
        }
    }
    // Keeps up with what the triggers are doing, closely while one of them runs.
    LaunchedEffect(actions.version, presented) {
        while (presented) {
            try {
                activity = session.envelope("$base/triggers/activity?state=live").rows("data")
            } catch (gone: CancellationException) {
                throw gone
            } catch (_: Exception) {
                // What was last known stays until the next time.
            }
            delay(if (activity.any { it.rows("running").isNotEmpty() }) RUNNING_REST else IDLE_REST)
        }
    }
    val known = triggers
    val failed = problem
    if (known == null) {
        if (failed == null) return NessieSkeleton(count = 4)
        return NessieErrorState(failed, layout = NessieStateLayout.Inline, onRetry = { attempt++ })
    }
    AdminAgentLine(
        if (agent.isAssistant) session.adminText("agents.triggers.personalDescription", "name" to agent.name)
        else session.adminText("agents.triggers.descriptionFor", "name" to agent.name),
    )
    ScheduleDoorways(session, agent, actions)
    AdminAgentProblem(actions)
    val linked = clients.map { it.text("triggerId") }.toSet()
    val live = known.filter { !it.optBoolean("done") && it.id !in linked }
    if (clients.isNotEmpty()) NessieSection {
        for (client in clients) key(client.text("endpointId")) { AdminAgentClientRow(session, client) }
    }
    for (group in AdminAgentTriggerGroup.entries) key(group) {
        val rows = live.filter { it.text("type") in group.kinds }
        if (rows.isNotEmpty()) NessieSection(title = group.title(session), footer = group.about(session)) {
            for (trigger in rows) key(trigger.id) {
                AdminAgentTriggerRow(
                    session, agent, trigger, group, activity.firstOrNull { it.text("triggerId") == trigger.id },
                    actions,
                )
            }
        }
    }
    val nothing = live.isEmpty() && clients.isEmpty() && !managed
    AdminAgentFeed(
        session, "$base/triggers/done", actions.version,
        failure = session.adminText("agents.triggers.done.loadError"),
    ) { rows ->
        if (rows.isNotEmpty()) {
            NessieSection(title = session.adminText("agents.triggers.done.heading")) {
                for (row in rows) key(row.obj("trigger").id) { AdminAgentRanRow(session, agent, row) }
            }
        } else if (nothing) {
            NessieEmptyState(
                session.adminText("agents.triggers.empty", "name" to agent.name),
                icon = NessieIconName.CalendarClock,
            )
        }
    }
}

@Composable
private fun ScheduleDoorways(session: AdminSession, agent: AdminAgentRecord, actions: AdminAgentActions) {
    if (agent.slug.isEmpty()) AdminAgentButton(
        session.adminText("agents.triggers.askAgent", "name" to agent.name), icon = NessieIconName.Message,
        busy = actions.busy == "ask", enabled = actions.busy == null,
    ) {
        actions.run("ask", session.adminText("agents.triggers.askFailed")) { openAdminAgent(agent, session) }
    }
    if (!session.viewer.isOwnerOrAdmin) return
    val automations = "/admin/automations?agent=" + segment(agent.id)
    NessieSection {
        if (agent.slug.isEmpty()) NessieListRow(
            session.adminText("agents.triggers.addByHand"), leading = NessieRowLeading.Icon(NessieIconName.Plus),
            accessory = NessieRowAccessory.Chevron, onClick = { session.open("$automations&new=1") },
        )
        NessieListRow(
            session.adminText("agents.triggers.seeAutomations"),
            leading = NessieRowLeading.Icon(NessieIconName.Automations), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open(automations) },
        )
    }
}

/** What a person who may not see an agent's triggers still decides: whether their own calendar count is posted. */
@Composable
private fun WeeklyTasks(session: AdminSession, agent: AdminAgentRecord, managed: Boolean) {
    val actions = rememberAdminAgentActions(session)
    AdminAgentLoad(
        session, workflowPath(agent.id) + "/weekly-projections", actions.version,
        failure = session.adminText("triggers.detail.loadFailed"),
    ) { answer ->
        val tasks = answer.rows("data").filter { it.optBoolean("eligible") || it.optBoolean("canWithdraw") }
        AdminAgentStack {
            for (task in tasks) key(task.id) {
                NessieSection(title = task.text("taskName").ifEmpty { null }) {
                    WeeklyPermission(session, task, actions)
                }
            }
            if (tasks.isEmpty() && !managed) {
                AdminAgentNote(session.adminText("agents.triggers.ownerCanSee", "name" to agent.name))
            }
        }
    }
    AdminAgentProblem(actions)
}

@Composable
private fun WeeklyPermission(session: AdminSession, task: JSONObject, actions: AdminAgentActions) {
    val given = task.optBoolean("canWithdraw")
    val scope = task.text("expectedScope")
    val failure = session.adminText("triggers.weeklyProjection.error")
    NessieSwitchRow(
        session.adminText("triggers.weeklyProjection.label"), given,
        { authorize ->
            actions.run(task.id, failure) {
                try {
                    session.post(
                        "/api/v1/workflows/triggers/" + segment(task.id) + "/weekly-projection",
                        agentBody("authorize" to authorize, "expectedScope" to scope),
                    )
                } finally {
                    actions.refresh()
                }
            }
        },
        detail = weeklyDetail(session, task), isBusy = actions.busy == task.id,
        lockedReason = if (scope.isEmpty()) failure else null,
    )
}

private fun weeklyDetail(session: AdminSession, task: JSONObject): String {
    if (task.optBoolean("canWithdraw") && !task.optBoolean("authorized")) {
        return session.adminText("triggers.weeklyProjection.stale")
    }
    val cron = task.obj("cadence").text("cron")
    return session.adminText(
        "triggers.weeklyProjection.description",
        "cron" to if (cron.isEmpty()) "" else TriggerFacts.schedule(cron, null, session.page.triggerSpeech()),
        "zone" to task.obj("cadence").text("timezone"), "channel" to task.text("channel"),
    )
}
