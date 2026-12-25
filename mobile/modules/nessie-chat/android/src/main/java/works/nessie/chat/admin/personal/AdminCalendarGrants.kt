package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

internal const val ADMIN_SEND_GRANTS_PATH = "/api/v1/comms/gmail/send-grants"

private fun adminBoundaryPresets(session: AdminSession): List<Pair<String, String>> = listOf(
    session.adminText("settingsConnections.boundary.routine") to
        session.adminText("settingsConnections.boundary.routineText"),
    session.adminText("settingsConnections.boundary.exceptCommitments") to
        session.adminText("settingsConnections.boundary.exceptCommitmentsText"),
    session.adminText("settingsConnections.boundary.scheduling") to
        session.adminText("settingsConnections.boundary.schedulingText"),
)

/** An agent as a choice: its name and who can see it. */
internal fun adminAgentChoice(session: AdminSession, agent: JSONObject): String {
    val visibility = if (agent.text("visibility") == "private") {
        session.adminText("agents.visibility.private")
    } else {
        session.adminText("agents.visibility.shared")
    }
    return agent.text("name") + " — " + visibility
}

/** Which agents may handle calendar actions from this account, and within what note. */
@Composable
internal fun AdminCalendarGrants(
    session: AdminSession, connection: JSONObject, grants: List<JSONObject>, canAdd: Boolean,
    parent: PageActions,
) {
    var editing by remember { mutableStateOf<JSONObject?>(null) }
    var adding by remember { mutableStateOf(false) }
    val rows = grants.filter { it.text("connectionId") == connection.id }
    val grant = editing

    if (adding) {
        AdminAddCalendarGrant(session, connection, rows.map { it.text("agentId") }, parent) { adding = false }
        return
    }
    if (grant != null) {
        AdminEditBoundary(session, grant, parent) { editing = null }
        return
    }
    AdminPersonalHint(session.adminText("settingsConnections.sendAuthorization.description"))
    AdminPersonalProblem(parent.error)
    if (rows.isEmpty()) NessieEmptyState(session.adminText("settingsConnections.sendAuthorization.empty"))
    rows.forEach { row ->
        key(row.id) {
            val judged = row.text("mode") == "judged"
            NessieSection {
                NessieListRow(
                    row.text("agentName"), subtitle = adminGrantDetail(session, row),
                    meta = row.text("accountEmail"),
                    accessory = if (judged) NessieRowAccessory.Chevron else null, subtitleLines = 10,
                    onClick = { if (judged) editing = row })
                NessieListRow(
                    session.adminText("settingsConnections.sendAuthorization.revoke"),
                    leading = NessieRowLeading.Icon(NessieIconName.Close), destructive = true,
                    onClick = {
                        parent.adminSave(
                            session,
                            failure = session.adminText("settingsConnections.sendAuthorization.revokeError"),
                        ) { session.delete("$ADMIN_SEND_GRANTS_PATH/${segment(row.id)}") }
                    })
            }
        }
    }
    if (canAdd) {
        AdminPersonalButtons {
            NessieButton(
                session.adminText("settingsConnections.send.add"), { adding = true },
                icon = NessieIconName.Plus)
        }
    }
}

private fun adminGrantDetail(session: AdminSession, grant: JSONObject): String {
    val judged = grant.text("mode") == "judged"
    val expires = grant.text("expiresAt")
    val lines = mutableListOf(
        if (judged) session.adminText("settingsConnections.sendAuthorization.judged")
        else session.adminText("settingsConnections.sendAuthorization.onRequest"),
        if (expires.isEmpty()) session.adminText("settingsConnections.sendAuthorization.untilRevoked")
        else session.adminText(
            "settingsConnections.sendAuthorization.untilDate", "date" to adminPersonalWhen(session, expires)))
    if (judged) {
        val sent = grant.optInt("decidedCount")
        val asked = grant.optInt("askedCount")
        lines.add(
            if (sent == 0 && asked == 0) {
                session.adminText("settingsConnections.sendAuthorization.noDecisions")
            } else {
                session.adminText("settingsConnections.sendAuthorization.sentCount", "count" to sent) + " · " +
                    session.adminText("settingsConnections.sendAuthorization.askedCount", "count" to asked)
            })
        lines.add(grant.text("boundary"))
    }
    return lines.filter { it.isNotEmpty() }.joinToString("\n")
}

/** The note an agent decides within: presets to start from, then the person's own words. */
@Composable
private fun AdminBoundaryField(session: AdminSession, boundary: String, change: (String) -> Unit) {
    val empty = boundary.isNotEmpty() && boundary.isBlank()
    AdminPersonalButtons {
        adminBoundaryPresets(session).forEach { (label, text) ->
            NessieButton(label, { change(text) }, variant = NessieButtonVariant.Tinted)
        }
    }
    NessiePageMargin {
        NessieFormField(
            session.adminText("settingsConnections.boundary.ariaLabel"),
            help = session.adminText("settingsConnections.boundary.help"),
            error = if (empty) session.adminText("settingsConnections.boundary.emptyError") else null,
        ) {
            NessieTextArea(
                boundary, change, session.adminText("settingsConnections.boundary.placeholder"),
                minLines = 3, maxLines = 10, hasError = empty)
        }
    }
}

@Composable
private fun AdminEditBoundary(
    session: AdminSession, grant: JSONObject, parent: PageActions, done: () -> Unit,
) {
    var boundary by remember { mutableStateOf(grant.text("boundary")) }
    NessieSectionHeader(grant.text("agentName"))
    AdminBoundaryField(session, boundary) { boundary = it }
    AdminPersonalProblem(parent.error)
    AdminPersonalButtons {
        NessieButton(
            session.adminText("common.save"),
            {
                parent.adminSave(
                    session, failure = session.adminText("settingsConnections.sendAuthorization.saveError"),
                ) {
                    val body = JSONObject().put("connectionId", grant.text("connectionId"))
                        .put("agentId", grant.text("agentId")).put("duration", "30d").put("mode", "judged")
                        .put("boundary", boundary)
                    session.post(ADMIN_SEND_GRANTS_PATH, body)
                    done()
                }
            },
            variant = NessieButtonVariant.Primary, isLoading = parent.busy != null,
            enabled = boundary.isNotBlank())
        NessieButton(session.adminText("common.cancel"), done)
    }
}

@Composable
private fun AdminAddCalendarGrant(
    session: AdminSession, connection: JSONObject, granted: List<String>, parent: PageActions, done: () -> Unit,
) {
    var agentId by remember { mutableStateOf<String?>(null) }
    var mode by remember { mutableStateOf("judged") }
    var boundary by remember { mutableStateOf("") }
    var choosing by remember { mutableStateOf(false) }
    val ready = agentId != null && (mode != "judged" || boundary.isNotBlank())
    val title = session.adminText("settingsConnections.send.agent")
    val choose = session.adminText("settingsConnections.send.chooseAgent")

    AdminPersonalLoad(
        session, "admin-grant-agents", 0,
        load = {
            val assistant = try {
                session.get("/api/v1/messaging/personal-assistant").optJSONObject("agent")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
            listOfNotNull(assistant) + adminPersonalList(session, "/api/v1/agents")
        },
        failure = session.adminText("settingsConnections.accountsPresentation.couldNotLoadAgents"),
    ) { all ->
        val agents = all.filter { it.id !in granted }
        val chosen = agents.firstOrNull { it.id == agentId }?.text("name")
        NessieSection {
            NessieListRow(
                title, subtitle = chosen ?: choose, accessory = NessieRowAccessory.Chevron,
                onClick = { choosing = true })
        }
        NessieSelectSheet(
            title, choosing, { choosing = false },
            agents.map { NessieOption(it.id, adminAgentChoice(session, it)) }, choose, agentId,
        ) { agentId = it }
    }
    NessieSection(
        title = session.adminText(
            "settingsConnections.send.allowedWith", "account" to connection.text("externalUserId")),
    ) {
        NessieChoiceRow(
            session.adminText("settingsConnections.send.judged"), mode == "judged", { mode = "judged" },
            detail = session.adminText("settingsConnections.send.judgedDescription"))
        NessieChoiceRow(
            session.adminText("settingsConnections.send.always"), mode == "always", { mode = "always" },
            detail = session.adminText("settingsConnections.send.alwaysDescription"))
    }
    if (mode == "judged") AdminBoundaryField(session, boundary) { boundary = it }
    AdminPersonalHint(session.adminText("settingsConnections.send.scopeNotice"))
    AdminPersonalProblem(parent.error)
    AdminPersonalButtons {
        NessieButton(
            session.adminText("settingsConnections.send.save"),
            {
                val agent = agentId
                if (agent != null) {
                    parent.adminSave(
                        session, failure = session.adminText("settingsConnections.send.saveError"),
                    ) {
                        val body = JSONObject().put("connectionId", connection.id).put("agentId", agent)
                            .put("duration", "forever").put("mode", mode)
                        if (mode == "judged") body.put("boundary", boundary)
                        session.post(ADMIN_SEND_GRANTS_PATH, body)
                        done()
                    }
                }
            },
            variant = NessieButtonVariant.Primary, isLoading = parent.busy != null, enabled = ready)
        NessieButton(session.adminText("settingsConnections.send.cancel"), done)
    }
}
