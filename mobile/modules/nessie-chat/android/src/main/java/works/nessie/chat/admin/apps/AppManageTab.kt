package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** Manage: how a custom app is reached, what still waits for review, and whether members may connect it. */
@Composable
internal fun AppManageTab(session: AdminSession, app: JSONObject, deepCrm: Boolean, onChanged: () -> Unit) {
    AppsStack {
        if (app.optBoolean("canEditTransport")) AppTransport(session, app.id)
        if (session.viewer.isOwnerOrAdmin) {
            if (!deepCrm) AppReviewCapabilities(session, app, onChanged)
            AppLockSection(session, app, onChanged)
        }
    }
}

/** The connection method of a custom app; a change saves at once. */
@Composable
private fun AppTransport(session: AdminSession, appId: String) {
    var chosen by remember { mutableStateOf("") }
    var save by remember { mutableStateOf(NessieSaveState.Idle) }
    val scope = rememberCoroutineScope()
    val path = "/api/v1/integrations/mcp/catalog/${segment(appId)}"
    fun change(value: String) {
        chosen = value
        save = NessieSaveState.Saving
        scope.launch {
            try {
                session.patch("$path/transport", appsBody("transport" to value))
                if (chosen == value) save = NessieSaveState.Saved
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                if (chosen == value) save = NessieSaveState.Failed
            }
        }
    }
    NessieSectionHeader(session.adminText("apps.manage.transportTitle"))
    AppsProse(session.adminText("apps.manage.transportExplanation"))
    AppsRead(
        session, "transport-$appId", { session.get(path) }, session.adminText("apps.manage.transportLoadFailed"),
    ) { answer, _ ->
        val config = answer.obj("defaultTransportConfig")
        val current = chosen.ifEmpty { config.text("transport") }
        NessieSection {
            NessieValueRow(session.adminText("apps.manage.transportAddress"), config.text("url"))
        }
        NessiePageMargin {
            val label = session.adminText("apps.manage.transportLabel")
            NessieFormField(label) {
                NessieSegmentedControl(
                    label, current, ::change,
                    listOf(
                        NessieOption("http", session.adminText("apps.manage.transportHttp")),
                        NessieOption("sse", session.adminText("apps.manage.transportSse")),
                    ),
                )
            }
        }
        NessiePageMargin { NessieSaveStatus(save, onRetry = { change(current) }) }
    }
}

/** The capabilities nobody can use until an administrator approves them. */
@Composable
private fun AppReviewCapabilities(session: AdminSession, app: JSONObject, onChanged: () -> Unit) {
    var turn by remember { mutableIntStateOf(0) }
    val write = rememberAppsWrite(session)
    NessieSectionHeader(session.adminText("apps.manage.reviewCapabilities"))
    AppsRead(
        session, "review-${app.id}-$turn",
        { session.envelope("/api/v1/integrations/mcp/tools?status=pending_review") },
        session.adminText("apps.manage.checkFailed"),
    ) { answer, _ ->
        val connections = app.rows("connections")
        val ids = connections.map { it.id }.toSet()
        val waiting = answer.rows("data").filter { it.text("mcpInstanceId") in ids }
        fun accountName(id: String) =
            connections.firstOrNull { it.id == id }?.text("displayName").orEmpty()
        fun decide(status: String) {
            val entries = waiting.map { it.id }
            write.run(session.adminText("apps.manage.reviewSaveFailed")) {
                session.post(
                    "/api/v1/integrations/mcp/tools/status",
                    appsBody("status" to status, "toolRegistryEntryIds" to appsArray(entries)),
                )
                turn++
                onChanged()
            }
        }
        if (waiting.isEmpty()) {
            AppsProse(session.adminText("apps.manage.nothingWaiting"))
        } else {
            NessiePageMargin {
                NessieNotice(
                    if (waiting.size == 1) session.adminText("apps.manage.oneWaiting")
                    else session.adminText("apps.manage.manyWaiting", "count" to waiting.size),
                    tone = NessieTone.Warning,
                )
            }
            NessieSection {
                waiting.forEach { tool ->
                    key(tool.id) {
                        NessieListRow(
                            appsLabel(tool), subtitle = tool.appsText("description"),
                            meta = if (connections.size > 1) accountName(tool.text("mcpInstanceId")) else null,
                            subtitleLines = 6,
                        )
                    }
                }
            }
            AppsFailure(write.failure)
            AppsAction(
                session.adminText("apps.manage.approveAll"), variant = NessieButtonVariant.Primary,
                disabled = write.busy,
            ) { decide("active") }
            AppsAction(session.adminText("apps.manage.keepOff"), disabled = write.busy) { decide("disabled") }
            val instances = waiting.map { it.text("mcpInstanceId") }.distinct()
            NessieSection {
                instances.forEach { id ->
                    key(id) {
                        NessieListRow(
                            session.adminText("apps.manage.reviewOneByOne"),
                            subtitle = if (instances.size > 1) accountName(id) else null,
                            accessory = NessieRowAccessory.Chevron,
                            onClick = {
                                session.open(
                                    "/admin/advanced/tools?status=pending_review&instance=${segment(id)}",
                                )
                            },
                        )
                    }
                }
            }
        }
    }
}
