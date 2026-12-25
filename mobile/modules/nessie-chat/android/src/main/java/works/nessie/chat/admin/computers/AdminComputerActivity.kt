package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

/** The Activity tab: edits waiting for the reader, what ran lately and the standing access on this machine. */
@Composable
internal fun AdminComputerActivity(session: AdminSession, data: AdminComputerData, actions: PageActions) {
    var drafts by remember { mutableStateOf(false) }
    AdminComputerLoad(
        session, key = actions.version to drafts,
        load = { session.computerRows("/api/v1/executors/executor-workspace-reviews/mine") },
    ) { rows ->
        AdminComputerWaiting(session, rows.filter { it.text("executorId") == data.id }) { drafts = true }
    }
    AdminComputerHistory(session, data)
    if (data.canManage && data.privateScope) AdminComputerStanding(session, data.id)
    NessieSheet(
        session.adminText("executors.drafts.title"), drafts, { drafts = false }, size = NessieSheetSize.Large,
    ) { AdminComputerDrafts(session, data.id) }
}

@Composable
private fun AdminComputerWaiting(session: AdminSession, rows: List<JSONObject>, open: () -> Unit) {
    NessieSection {
        NessieListRow(
            session.adminText("computerPage.drafts.title"),
            subtitle = session.adminText("computerPage.drafts.description"), subtitleLines = 10,
        )
        if (rows.isEmpty()) NessieListRow(session.adminText("computerPage.drafts.none"))
        rows.forEach { row ->
            val count = row.optJSONArray("changes")?.length() ?: 0
            key(row.text("commandId")) {
                NessieListRow(
                    session.adminText("computerPage.drafts.files_${session.computerForm(count)}", "count" to count),
                    subtitle = session.adminText(
                        "computerPage.drafts.edited", "ago" to session.computerAgo(row.text("acknowledgedAt")),
                    ),
                    meta = session.adminText("computerPage.drafts.review"),
                    accessory = NessieRowAccessory.Chevron, onClick = open,
                )
            }
        }
    }
}

@Composable
private fun AdminComputerHistory(session: AdminSession, data: AdminComputerData) {
    val rows = data.access.rows("sessions").sortedByDescending { it.text("updatedAt") }
    NessieSection {
        NessieListRow(session.adminText("computerPage.history.title"))
        if (rows.isEmpty()) NessieListRow(session.adminText("computerPage.history.none"))
        rows.forEach { row ->
            val channel = row.text("originChannelId")
            val linked = channel.isNotEmpty()
            key(row.id) {
                NessieListRow(
                    session.adminText(
                        "computerPage.history.line",
                        "work" to session.historyWork(row.text("profile")),
                        "state" to session.historyState(row.text("status")),
                    ),
                    subtitle = session.computerAgo(row.text("updatedAt")),
                    meta = if (linked) session.adminText("computerPage.history.conversation") else null,
                    accessory = if (linked) NessieRowAccessory.Chevron else null,
                    subtitleLines = 3,
                    onClick = if (linked) ({ session.open("/channels/${segment(channel)}") }) else null,
                )
            }
        }
    }
}

private fun AdminSession.historyWork(profile: String): String = when (profile) {
    "connected_browser" -> adminText("computerPage.history.work.browser")
    "workspace_sandbox" -> adminText("computerPage.history.work.files")
    else -> adminText("computerPage.history.work.coding")
}

private fun AdminSession.historyState(status: String): String = when (status) {
    "active" -> adminText("computerPage.history.state.running")
    "pending" -> adminText("computerPage.history.state.starting")
    "attention", "detached", "stopped", "failed" -> adminText("computerPage.history.state.${status}")
    else -> status
}

/** Ticket triggers whose work runs on this machine as its owner, each of which the viewer may end. */
@Composable
private fun AdminComputerStanding(session: AdminSession, computerId: String) {
    val actions = rememberActions()
    var ending by remember { mutableStateOf<JSONObject?>(null) }
    NessieSection {
        NessieListRow(
            session.adminText("executors.standing.title"),
            subtitle = session.adminText("executors.standing.description"), subtitleLines = 12,
        )
    }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    AdminComputerLoad(
        session, key = actions.version, every = 30_000,
        failure = session.adminText("executors.standing.loadError"),
        load = {
            session.get("/api/v1/workflows/executors/${segment(computerId)}/standing-policies").rows("policies")
        },
    ) { policies ->
        if (policies.isEmpty()) AdminComputerNote(session.adminText("executors.standing.empty"))
        policies.forEach { policy ->
            key(policy.id) { AdminComputerPolicy(session, policy, actions.busy == policy.id) { ending = policy } }
        }
    }
    val policy = ending
    NessieConfirm(
        isPresented = policy != null,
        title = session.adminText(
            "executors.standing.end.title", "trigger" to policy?.let { session.triggerName(it) }.orEmpty(),
        ),
        confirmTitle = session.adminText("executors.standing.end.confirm"),
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = {
            ending = null
            if (policy != null) {
                actions.computerWrite(policy.id, session.adminText("executors.standing.end.failed")) {
                    session.post("/api/v1/workflows/standing-policies/${segment(policy.id)}/end")
                }
            }
        },
        onDismiss = { ending = null },
        message = policy?.let { session.endBody(it) },
    )
}

private fun AdminSession.triggerName(policy: JSONObject): String {
    val trigger = policy.optJSONObject("trigger") ?: return adminText("executors.standing.trigger.deleted")
    return adminText("executors.standing.trigger.named", "name" to trigger.text("name"))
}

private fun AdminSession.endBody(policy: JSONObject): String {
    val author = "author" to policy.text("authorName")
    val trigger = policy.optJSONObject("trigger")
        ?: return adminText("executors.standing.end.bodyDeleted", author)
    return adminText("executors.standing.end.bodyNamed", author, "trigger" to trigger.text("name"))
}

private fun AdminSession.stateLine(policy: JSONObject): String {
    val author = "author" to policy.text("authorName")
    return when (policy.text("status")) {
        "preparing" -> adminText("executors.standing.state.preparingLine", author)
        "suspended" -> {
            val reason = when (policy.text("suspendedReason")) {
                "trigger_changed" -> adminText("executors.standing.reason.triggerChanged")
                "descriptor_changed" -> adminText("executors.standing.reason.descriptorChanged")
                "agent_changed" -> adminText("executors.standing.reason.agentChanged")
                else -> adminText("executors.standing.reason.fallback")
            }
            adminText("executors.standing.state.suspendedLine", "reason" to reason, author)
        }
        else -> ""
    }
}

@Composable
private fun AdminComputerPolicy(session: AdminSession, policy: JSONObject, busy: Boolean, end: () -> Unit) {
    val status = policy.text("status")
    val tickets = policy.optInt("activeTickets")
    val trigger = policy.optJSONObject("trigger")
    val holder = policy.optJSONObject("holdingTicket")
    val form = if (tickets == 0) "zero" else session.computerForm(tickets)
    NessieSection {
        NessieListRow(
            session.triggerName(policy),
            subtitle = listOf(
                policy.text("agentName").ifEmpty { session.adminText("executors.standing.agentMissing") },
                session.adminText("executors.standing.setUpBy", "author" to policy.text("authorName")),
                session.adminText("executors.standing.tickets_${form}", "count" to tickets),
                session.stateLine(policy),
            ).filter(String::isNotEmpty).joinToString("\n"),
            accessory = NessieRowAccessory.Pill(
                session.adminText("executors.standing.status.${status}"), standingTone(status),
            ),
            subtitleLines = 10,
            onClick = trigger?.let { { session.open("/admin/automations/triggers/${segment(it.id)}") } },
        )
        if (holder != null) AdminComputerHolder(session, holder)
    }
    if (policy.optBoolean("viewerCanEnd") && status != "ended") {
        AdminComputerButton(
            session.adminText("executors.standing.end.action"), NessieButtonVariant.Secondary,
            destructive = true, busy = busy, onClick = end,
        )
    }
}

@Composable
private fun AdminComputerHolder(session: AdminSession, holder: JSONObject) {
    val title = holder.text("title")
    val readable = title.isNotEmpty()
    val path = "/projects/${segment(holder.text("projectId"))}/board?task=${adminQuery(holder.text("taskId"))}"
    NessieListRow(
        title.ifEmpty { session.adminText("executors.standing.unreadableHolder") },
        subtitle = if (holder.text("status") == "paused") session.adminText("executors.standing.holder.paused")
        else session.adminText("executors.standing.holder.working"),
        accessory = if (readable) NessieRowAccessory.Chevron else null,
        subtitleLines = 3,
        onClick = if (readable) ({ session.open(path) }) else null,
    )
}

private fun standingTone(status: String): NessieTone = when (status) {
    "live" -> NessieTone.Success
    "suspended" -> NessieTone.Warning
    "preparing" -> NessieTone.Accent
    else -> NessieTone.Neutral
}
