package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Agents with access: per connected account where there is one, else the app's capabilities per agent. */
@Composable
internal fun AppAgentsTab(session: AdminSession, app: JSONObject, deepCrm: Boolean) {
    var chosen by remember { mutableStateOf("") }
    val connections = app.rows("connections")
    if (connections.isEmpty() || deepCrm) {
        AppDirectAccess(session, app, perTool = deepCrm)
        return
    }
    val current = connections.firstOrNull { it.id == chosen } ?: connections.first()
    AppsStack {
        if (connections.size > 1) {
            val title = session.adminText("apps.books.connection")
            NessiePageMargin {
                NessieFormField(title) {
                    NessieSelect(
                        title, current.id, { chosen = it },
                        connections.map { NessieOption(it.id, it.text("displayName")) },
                    )
                }
            }
        } else {
            NessieSectionHeader(current.text("displayName"))
        }
        key(current.id) { AccountAgentsBlock(session, "app:${current.id}") }
    }
}

/**
 * The app-wide switch: one agent's access is written as the same verdict on every grantable capability.
 * [perTool] says the app's tools are chosen one by one on the agent's page (DeepCRM).
 */
@Composable
private fun AppDirectAccess(session: AdminSession, app: JSONObject, perTool: Boolean) {
    var tools by remember { mutableStateOf(emptyList<JSONObject>()) }
    var targets by remember { mutableStateOf(emptyList<JSONObject>()) }
    var loaded by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    var turn by remember { mutableIntStateOf(0) }
    var selected by remember { mutableStateOf("") }
    val write = rememberAppsWrite(session)
    val canManage = session.viewer.isOwnerOrAdmin
    val connectionIds = app.rows("connections").map { it.id }
    val projection = AppAccessProjection(tools, connectionIds)
    val managed = canManage && connectionIds.isNotEmpty() && projection.grantable.isNotEmpty()
    val reaching = app.rows("agentsWithAccess")
    val rows = if (!managed) {
        reaching.map(AppAccessRow::observed)
    } else {
        val reachable = reaching.map { it.text("agentId") }.toSet()
        targets.map { AppAccessRow.target(it, projection, reachable) }
    }
    LaunchedEffect(turn) {
        failure = null
        if (!canManage) {
            loaded = true
            return@LaunchedEffect
        }
        try {
            val nextTools = session.envelope("/api/v1/integrations/mcp/tools").rows("data")
            targets = session.envelope("/api/v1/integrations/mcp/tools/policy-targets").rows("data")
            tools = nextTools
            loaded = true
        } catch (error: CancellationException) {
            throw error
        } catch (error: Throwable) {
            failure = session.appsError(error, session.adminText("apps.agentAccess.loadError"))
        }
    }
    fun set(agentId: String, enabled: Boolean) {
        val entries = projection.grantable.map { it.first }
        val failed = session.adminText("apps.agentAccess.writeFailed")
        write.run(failed) {
            var landed = 0
            try {
                entries.forEach { entry ->
                    session.patch(
                        "/api/v1/integrations/mcp/tools/${segment(entry)}/policy-targets/${segment(agentId)}",
                        appsBody("enabled" to enabled),
                    )
                    landed++
                }
            } catch (error: PageFailure) {
                if (landed == 0) throw error
                turn++
                write.failure = session.adminText(
                    "apps.agentAccess.partialWrite", "landed" to landed, "total" to entries.size,
                ) + " " + session.appsError(error, failed)
                return@run
            }
            turn++
        }
    }

    AppsStack {
        if (loaded && canManage && connectionIds.isNotEmpty()) AppAccessNotice(session, projection)
        val message = failure
        if (message != null) {
            NessieErrorState(message, layout = NessieStateLayout.Inline, onRetry = { turn++ })
        } else if (!loaded) {
            NessieSpinner(label = session.adminText("apps.agentAccess.loading"))
        } else {
            val headline = if (!managed) {
                session.adminPlural("apps.agentAccess.agentsCanUse", rows.size)
            } else {
                session.adminText(
                    "apps.agentAccess.agentsAllowed",
                    "allowed" to rows.count { it.allowed }, "total" to rows.size,
                )
            }
            val timing = "timing" to session.adminText("apps.agentAccess.changeTiming")
            val consequence = when {
                !managed -> session.adminText("apps.agentAccess.observedConsequence")
                projection.open.isEmpty() -> session.adminText("apps.agentAccess.deniedConsequence", timing)
                else -> session.adminText("apps.agentAccess.openConsequence", timing)
            }
            if (rows.isEmpty() || (managed && rows.none { it.allowed })) {
                NessieEmptyState(
                    session.adminText("apps.detail.noAgents"),
                    message = if (connectionIds.isEmpty()) session.adminText("apps.detail.agentsNotConnected")
                    else session.adminText("apps.detail.agentsConnected"),
                    icon = NessieIconName.Bot,
                )
            }
            if (rows.isNotEmpty()) {
                AppsProse(headline)
                NessieSection {
                    rows.forEach { row ->
                        key(row.id) {
                            NessieListRow(
                                row.name,
                                subtitle = appsJoin(
                                    if (row.assistant) session.adminText("apps.agentAccess.assistant") else null,
                                    if (row.managed) row.summary(session) else row.role,
                                ),
                                leading = NessieRowLeading.Avatar(row.name),
                                accessory = NessieRowAccessory.Chevron, subtitleLines = 3,
                                onClick = {
                                    if (row.managed) selected = row.id
                                    else session.open(appAgentPath(row.id, perTool))
                                },
                            )
                        }
                    }
                }
            }
            AppsProse(consequence)
        }
    }
    val row = rows.firstOrNull { it.id == selected }
    NessieSheet(row?.name.orEmpty(), row != null, { selected = "" }) {
        if (row != null) {
            val names = arrayOf<Pair<String, Any?>>("agent" to row.name, "app" to app.text("displayName"))
            NessieSection {
                NessieListRow(
                    row.name, subtitle = row.summary(session), accessory = NessieRowAccessory.Chevron,
                    onClick = {
                        selected = ""
                        session.open(appAgentPath(row.id, false))
                    },
                )
                NessieSwitchRow(
                    if (row.on) session.adminText("apps.agentAccess.removeAccess", *names)
                    else session.adminText("apps.agentAccess.letUse", *names),
                    row.on, { if (!write.busy) set(row.id, it) }, isBusy = write.busy,
                )
            }
            val refused = write.failure
            val note = row.note(session)
            if (refused != null) {
                NessiePageMargin { NessieNotice(refused, tone = NessieTone.Danger) }
            } else if (note != null) {
                NessiePageMargin { NessieNotice(note, tone = NessieTone.Warning) }
            }
            if (perTool) {
                AppsAction(session.adminText("apps.agentAccess.chooseTools")) {
                    selected = ""
                    session.open(appAgentPath(row.id, true))
                }
            }
        }
    }
}

private fun appAgentPath(id: String, tools: Boolean): String {
    val base = "/admin/agents/${segment(id)}"
    return if (tools) "$base?tab=access#agent-tool-deep-crm" else base
}

@Composable
private fun AppAccessNotice(session: AdminSession, projection: AppAccessProjection) {
    val connection = projection.waitingConnectionId
    val grantable = projection.grantable.size
    val open = projection.open.size
    if (projection.waiting > 0 && connection != null) {
        NessiePageMargin {
            NessieNotice(
                if (grantable == 0 && open == 0) session.adminText("apps.agentAccess.waitingReview")
                else session.adminText("apps.agentAccess.waitingCount", "count" to projection.waiting),
                tone = NessieTone.Warning,
            )
        }
        AppsAction(session.adminText("apps.agentAccess.reviewCapabilities")) {
            session.open("/admin/advanced/tools?status=pending_review&instance=${segment(connection)}")
        }
        return
    }
    val message = when {
        grantable == 0 && open == 0 -> session.adminText("apps.agentAccess.noCapabilities")
        grantable == 0 -> session.adminText("apps.agentAccess.openToAll", "count" to open)
        open > 0 -> session.adminText(
            "apps.agentAccess.openAndGrantable", "open" to open, "grantable" to grantable,
        )
        else -> return
    }
    NessiePageMargin { NessieNotice(message) }
}
