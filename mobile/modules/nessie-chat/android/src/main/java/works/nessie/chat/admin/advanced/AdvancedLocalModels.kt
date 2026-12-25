package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Dictation on this device. The app's own dictation screen downloads, removes and opens the model. */
@Composable
internal fun AdvancedDeviceAudio(session: AdminSession) {
    NessieSection {
        NessieListRow(
            session.adminText("channels.child.voice.local.title"),
            subtitle = session.adminText("channels.child.voice.local.thisDevice"), subtitleLines = 6,
            leading = NessieRowLeading.Icon(NessieIconName.Microphone),
        )
    }
    AdvancedText(session.adminText("channels.child.voice.local.description"))
    NessieSection {
        NessieListRow(
            session.adminText("channels.child.voice.local.historyTitle"),
            subtitle = session.adminText("channels.child.voice.local.openNative"),
            accessory = NessieRowAccessory.Chevron, onClick = { session.openDictation() },
        )
    }
}

private class AdvancedLocalHosts(val hosts: List<JSONObject>, val computers: List<JSONObject>)

private suspend fun readHosts(session: AdminSession): AdvancedLocalHosts {
    val hosts = session.get("/api/v1/inference/local/hosts").rows("hosts").filter { it.text("role") == "local_weights" }
    val computers = try {
        session.envelope("/api/v1/executors").rows("data")
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        emptyList()
    }
    return AdvancedLocalHosts(hosts, computers)
}

private fun JSONObject.hostPaused(): Boolean =
    if (obj("resource").has("paused")) obj("resource").optBoolean("paused") else optBoolean("paused")

/** Models installed on this person's own computers: pause, share between requests, or disconnect. */
@Composable
internal fun AdvancedLocalModels(session: AdminSession, refresh: Int) {
    val actions = rememberAdvancedActions(session)
    var revoking by remember { mutableStateOf<JSONObject?>(null) }
    fun act(host: JSONObject, action: String) {
        actions.run(action, session.adminText("settingsConnections.localInference.host.actionFailed")) {
            session.post("/api/v1/inference/local/hosts/" + segment(host.id) + "/" + action)
            actions.refresh()
        }
    }
    AdvancedText(session.adminText("settingsConnections.localOllama.description"))
    AdvancedRead(
        session, "local-models", session.adminText("settingsConnections.localInference.host.loadFailed"),
        version = refresh to actions.version, every = 30_000, load = { readHosts(session) },
    ) { found ->
        if (found.hosts.isEmpty()) NessieEmptyState(
            session.adminText("settingsConnections.localOllama.title"),
            message = session.adminText("settingsConnections.localOllama.notConnected"),
            icon = NessieIconName.Computer,
        )
        found.hosts.forEach { host ->
            key(host.id) { HostCard(session, host, found.computers, actions, ::act) { revoking = host } }
        }
    }
    AdvancedOutcome(actions)
    AdvancedButton(session.adminText("settingsConnections.localOllama.pairedExecutors"), NessieIconName.Computer) {
        session.open("/admin/computers")
    }
    val target = revoking
    NessieConfirm(
        target != null, session.adminText("settingsConnections.localInference.host.disconnectTitle"),
        session.adminText("settingsConnections.localInference.host.disconnect"), session.adminText("common.cancel"),
        onConfirm = {
            revoking = null
            if (target != null) act(target, "revoke")
        },
        onDismiss = { revoking = null },
        message = session.adminText("settingsConnections.localInference.host.disconnectBody"),
    )
}

@Composable
private fun HostCard(
    session: AdminSession, host: JSONObject, computers: List<JSONObject>, actions: AdvancedActions,
    act: (JSONObject, String) -> Unit, revoke: () -> Unit,
) {
    val idle = actions.busy == null
    val paused = host.hostPaused()
    val name = if (host.text("transport") == "desktop") {
        session.adminText("settingsConnections.localOllama.desktopLabel")
    } else computers.firstOrNull { it.id == host.text("executorId") }?.text("label").orEmpty()
        .ifEmpty { host.text("displayLabel") }
    val availability = when (host.text("availability")) {
        "online" -> session.adminText("settingsConnections.localInference.host.onlineLabel")
        "offline" -> session.adminText("settingsConnections.localInference.host.offlineLabel")
        else -> session.adminText("settingsConnections.localInference.host.unknownLabel")
    }
    val tone = if (host.text("availability") == "online" && !paused) NessieTone.Success else NessieTone.Neutral
    NessieSection {
        NessieListRow(
            name, subtitle = hostWords(session, host), subtitleLines = 6,
            accessory = NessieRowAccessory.Pill(availability, tone),
        )
        if (host.text("transport") == "executor" && host.text("executorId").isNotEmpty()) NessieListRow(
            session.adminText("settingsConnections.localInference.openComputer"),
            accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/admin/computers/" + host.text("executorId")) },
        )
        if (host.text("status") != "revoked") {
            val uncertain = host.obj("resource").text("healthReason") == "termination_uncertain"
            NessieListRow(
                if (paused) session.adminText("settingsConnections.localInference.host.resume")
                else session.adminText("settingsConnections.localInference.host.pause"),
                onClick = { act(host, if (paused) "resume" else "pause") }.takeIf { idle && !uncertain },
            )
            NessieListRow(
                session.adminText("settingsConnections.localInference.host.disconnect"), destructive = true,
                onClick = revoke.takeIf { idle },
            )
        }
    }
    val resource = host.optJSONObject("resource") ?: return
    AdvancedChoice(
        session.adminText("settingsConnections.localInference.requestsAtOnce"), resource.advancedCount("capacity"),
        { capacity ->
            actions.run("capacity", session.adminText("settingsConnections.localInference.host.capacityFailed")) {
                session.post(
                    "/api/v1/inference/local/hosts/" + segment(host.id) + "/capacity",
                    JSONObject().put("capacity", capacity),
                )
                actions.refresh()
            }
        },
        (1..16).map { NessieOption(it, it.toString()) }, enabled = idle,
        help = session.adminText("settingsConnections.localInference.host.sharedCapacity"),
    )
}

private fun hostWords(session: AdminSession, host: JSONObject): String = when {
    host.text("status") == "revoked" -> session.adminText("settingsConnections.localInference.host.revoked")
    host.text("status") == "needs_rebinding" ->
        session.adminText("settingsConnections.localInference.host.needsRebinding")
    host.obj("resource").text("healthReason") == "termination_uncertain" ->
        session.adminText("settingsConnections.localInference.host.terminationUncertain")
    host.hostPaused() -> session.adminText("settingsConnections.localInference.host.paused")
    host.text("availability") == "unknown" -> session.adminText("settingsConnections.localInference.host.unknown")
    host.text("availability") == "offline" -> session.adminText("settingsConnections.localInference.host.offline")
    host.rows("models").isEmpty() -> session.adminText("settingsConnections.localInference.host.onlineNoModels")
    else -> session.adminText("settingsConnections.localInference.host.onlineReady")
}
