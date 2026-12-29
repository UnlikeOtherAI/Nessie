package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val PREVIEW = 160
private const val MESSAGE = 180

/** What an agent has been doing: its conversations, what failed, whom it asked for help, and the technical logs. */
@Composable
internal fun AdminAgentActivity(session: AdminSession, agentId: String) {
    var logs by remember { mutableStateOf(false) }
    var messages by remember { mutableStateOf(false) }
    val messagesTitle = session.adminText("agentPage.activity.messageDetails")

    NessieSectionHeader(session.adminText("agentPage.activity.conversations"))
    AdminAgentConversations(session, agentId, history = false)
    NessieSectionHeader(session.adminText("agentPage.activity.failedRuns"))
    AdminAgentLoad(
        session, AdminAgentPath.agent(agentId, "/run-failures"),
        failure = session.adminText("agents.runFailures.loadFailed"),
    ) { Failures(session, it.obj("data").rows("failures")) }
    AdminAgentLoad(
        session, AdminAgentPath.agent(agentId, "/children"),
        failure = session.adminText("agentPage.activity.helpersUnavailable"),
    ) { StartedHelpers(session, it.rows("data")) }
    NessieDisclosure(session.adminText("agentPage.activity.toolLog"), logs, { logs = it }) {
        AdminAgentLoad(session, AdminAgentPath.agent(agentId, "/activity")) { answer ->
            val recent = answer.obj("data").rows("recentToolCalls")
            AdminAgentStack {
                AdminAgentToolLog(
                    session, recent.ifEmpty { answer.obj("data").obj("currentRun").rows("toolCalls") },
                )
            }
        }
    }
    NessieSection {
        NessieListRow(
            messagesTitle, leading = NessieRowLeading.Icon(NessieIconName.Message),
            accessory = NessieRowAccessory.Chevron, onClick = { messages = true },
        )
    }
    NessieSheet(messagesTitle, messages, { messages = false }, size = NessieSheetSize.Large) {
        MessageLog(session, agentId)
    }
}

@Composable
private fun Failures(session: AdminSession, rows: List<JSONObject>) {
    if (rows.isEmpty()) return AdminAgentLine(session.adminText("agents.runFailures.empty"))
    NessieSection {
        for (row in rows) key(row.text("runId")) {
            NessieListRow(
                row.text("message"), subtitle = session.agentWords.date(row.text("failedAt")),
                leading = NessieRowLeading.Icon(NessieIconName.Warning), titleLines = 6,
            )
        }
    }
}

@Composable
private fun StartedHelpers(session: AdminSession, rows: List<JSONObject>) {
    if (rows.isEmpty()) return
    NessieSection(title = session.adminText("agentPage.activity.helpersStarted")) {
        for (child in rows) key(child.text("agentId")) {
            NessieListRow(
                child.text("name"),
                subtitle = child.text("purpose").ifEmpty { session.adminText("agents.subAgents.helper") },
                meta = AdminAgentRecord(child).status(session),
                leading = NessieRowLeading.Icon(NessieIconName.Bot), accessory = NessieRowAccessory.Chevron,
                subtitleLines = 3, onClick = { session.open("/admin/agents/" + segment(child.text("agentId"))) },
            )
        }
    }
}

/** The tools a run called, what came back, and the pictures they returned. */
@Composable
internal fun AdminAgentToolLog(session: AdminSession, entries: List<JSONObject>) {
    if (entries.isEmpty()) {
        return NessieEmptyState(session.adminText("agents.tools.noCalls"), icon = NessieIconName.Tools)
    }
    entries.forEachIndexed { index, entry ->
        key(index) {
            val took = entry.agentWhole("durationMs")
            NessieListRow(
                entry.text("toolName"),
                subtitle = entry.text("outputPreview").ifEmpty { entry.text("inputSummary") }.take(PREVIEW),
                meta = agentJoined(
                    toolOutcome(session, entry), if (took > 0) session.agentWords.number(took) + " ms" else null,
                ),
                leading = NessieRowLeading.Icon(NessieIconName.Tools), subtitleLines = 4,
            )
            for (image in entry.rows("attachments")) key(image.text("attachmentId")) {
                val base = "/api/attachments/" + segment(image.text("attachmentId"))
                AdminAgentPhoto(session, if (image.optBoolean("hasThumbnail")) "$base/thumbnail" else base)
            }
        }
    }
}

private fun toolOutcome(session: AdminSession, entry: JSONObject): String = when (entry.opt("success")) {
    true -> session.adminText("agents.tools.success")
    false -> session.adminText("agents.tools.failed")
    else -> session.adminText("agents.tools.running")
}

/** The raw messages behind an agent's conversations, for finding out what it was really sent. */
@Composable
private fun MessageLog(session: AdminSession, agentId: String) {
    AdminAgentFeed(
        session, AdminAgentPath.agent(agentId, "/messages"),
        failure = session.adminText("agentPage.activity.messagePageUnavailable"),
    ) { rows ->
        if (rows.isEmpty()) {
            NessieEmptyState(session.adminText("agentPage.activity.noVisibleMessages"), icon = NessieIconName.Message)
        } else {
            NessieSection {
                rows.forEachIndexed { index, message ->
                    key(index) {
                        NessieListRow(
                            messageRole(session, message.text("role")), subtitle = messageWords(session, message),
                            meta = session.agentWords.date(message.text("timestamp")), subtitleLines = 6,
                        )
                    }
                }
            }
        }
    }
}

private fun messageRole(session: AdminSession, role: String): String = when (role) {
    "user" -> session.adminText("agents.messages.roles.user")
    "system" -> session.adminText("agents.messages.roles.system")
    else -> session.adminText("agents.messages.roles.assistant")
}

private fun messageWords(session: AdminSession, message: JSONObject): String {
    val plain = agentNotice(session, message.text("contentPreview"), message.optJSONObject("notice"))
        .split(Regex("\\s+")).filter { it.isNotEmpty() }.joinToString(" ")
    return if (plain.length <= MESSAGE) plain else plain.take(MESSAGE - 1) + "…"
}
