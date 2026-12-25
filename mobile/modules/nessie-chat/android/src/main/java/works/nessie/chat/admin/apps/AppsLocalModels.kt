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

/** The models on the viewer's own computers: what each is doing, and pausing or disconnecting it. */
@Composable
internal fun AppsLocalModels(session: AdminSession) {
    var computers by remember { mutableStateOf(emptyList<JSONObject>()) }
    var turn by remember { mutableIntStateOf(0) }
    var disconnecting by remember { mutableStateOf("") }
    val write = rememberAppsWrite(session)
    LaunchedEffect(Unit) {
        computers = try {
            session.envelope("/api/v1/executors").rows("data")
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            emptyList()
        }
    }
    fun act(hostId: String, action: String, body: JSONObject = JSONObject()) {
        val failed = if (action == "capacity") {
            session.adminText("settingsConnections.localInference.host.capacityFailed")
        } else {
            session.adminText("settingsConnections.localInference.host.actionFailed")
        }
        write.run(failed) {
            session.post("/api/v1/inference/local/hosts/${segment(hostId)}/$action", body)
            turn++
        }
    }
    AppsStack {
        NessieSectionHeader(session.adminText("settingsConnections.localOllama.title"))
        AppsProse(session.adminText("settingsConnections.localOllama.description"))
        AppsAction(session.adminText("settingsConnections.localOllama.pairedExecutors")) {
            session.open("/admin/computers")
        }
        AppsRead(
            session, "local-hosts-$turn", { session.get("/api/v1/inference/local/hosts") },
            session.adminText("settingsConnections.localInference.host.loadFailed"),
        ) { data, _ ->
            val hosts = data.rows("hosts").filter { it.text("role") == "local_weights" }
            AppsStack {
                if (hosts.isEmpty()) {
                    NessieEmptyState(
                        session.adminText("settingsConnections.localOllama.notConnected"),
                        icon = NessieIconName.Computer,
                    )
                }
                hosts.forEach { host ->
                    key(host.id) {
                        AppsLocalHost(
                            session, host, computers, write.busy,
                            onCapacity = { act(host.id, "capacity", appsBody("capacity" to it)) },
                            onToggle = { act(host.id, it) },
                            onDisconnect = { disconnecting = host.id },
                        )
                    }
                }
            }
        }
        AppsFailure(write.failure)
    }
    // Confirming dismisses first, so the computer is held here before the state is cleared.
    val leaving = disconnecting
    NessieConfirm(
        leaving.isNotEmpty(),
        session.adminText("settingsConnections.localInference.host.disconnectTitle"),
        confirmTitle = session.adminText("settingsConnections.localInference.host.disconnect"),
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = { act(leaving, "revoke") }, onDismiss = { disconnecting = "" },
        message = session.adminText("settingsConnections.localInference.host.disconnectBody"),
    )
}

private fun localHostCopy(session: AdminSession, host: JSONObject, paused: Boolean): String {
    val resource = host.obj("resource")
    return when {
        host.text("status") == "revoked" -> session.adminText("settingsConnections.localInference.host.revoked")
        host.text("status") == "needs_rebinding" ->
            session.adminText("settingsConnections.localInference.host.needsRebinding")
        resource.text("healthReason") == "termination_uncertain" ->
            session.adminText("settingsConnections.localInference.host.terminationUncertain")
        paused -> session.adminText("settingsConnections.localInference.host.paused")
        host.text("availability") == "unknown" ->
            session.adminText("settingsConnections.localInference.host.unknown")
        host.text("availability") == "offline" ->
            session.adminText("settingsConnections.localInference.host.offline")
        host.rows("models").isEmpty() ->
            session.adminText("settingsConnections.localInference.host.onlineNoModels")
        else -> session.adminText("settingsConnections.localInference.host.onlineReady")
    }
}

@Composable
private fun AppsLocalHost(
    session: AdminSession, host: JSONObject, computers: List<JSONObject>, busy: Boolean,
    onCapacity: (Int) -> Unit, onToggle: (String) -> Unit, onDisconnect: () -> Unit,
) {
    val resource = host.obj("resource")
    val hasResource = !host.isNull("resource")
    val paused = resource.appsBool("paused") ?: host.optBoolean("paused")
    val name = if (host.text("transport") == "desktop") {
        session.adminText("settingsConnections.localOllama.desktopLabel")
    } else {
        computers.firstOrNull { it.id == host.text("executorId") }?.let(::appsLabel)
            ?: host.text("displayLabel")
    }
    val (state, tone) = when (host.text("availability")) {
        "online" -> session.adminText("settingsConnections.localInference.host.onlineLabel") to NessieTone.Success
        "offline" ->
            session.adminText("settingsConnections.localInference.host.offlineLabel") to NessieTone.Neutral
        else -> session.adminText("settingsConnections.localInference.host.unknownLabel") to NessieTone.Warning
    }
    val atOnce = session.adminText("settingsConnections.localInference.requestsAtOnce")
    NessieSection {
        NessieListRow(
            name, subtitle = localHostCopy(session, host, paused),
            accessory = NessieRowAccessory.Pill(state, tone), subtitleLines = 6,
        )
        if (hasResource) NessieValueRow(atOnce, resource.optInt("capacity").toString())
    }
    if (hasResource) {
        AppsProse(session.adminText("settingsConnections.localInference.host.sharedCapacity"))
        NessiePageMargin {
            NessieFormField(atOnce) {
                NessieSelect(
                    atOnce, resource.optInt("capacity"), onCapacity,
                    (1..16).map { NessieOption(it, it.toString()) },
                )
            }
        }
    }
    val executor = host.text("executorId")
    if (host.text("transport") == "executor" && executor.isNotEmpty()) {
        AppsAction(session.adminText("settingsConnections.localInference.openComputer")) {
            session.open("/admin/computers/${segment(executor)}")
        }
    }
    if (host.text("status") != "revoked") {
        AppsAction(
            if (paused) session.adminText("settingsConnections.localInference.host.resume")
            else session.adminText("settingsConnections.localInference.host.pause"),
            disabled = busy || resource.text("healthReason") == "termination_uncertain",
        ) { onToggle(if (paused) "resume" else "pause") }
        AppsAction(
            session.adminText("settingsConnections.localInference.host.disconnect"), destructive = true,
            disabled = busy, onClick = onDisconnect,
        )
    }
}
