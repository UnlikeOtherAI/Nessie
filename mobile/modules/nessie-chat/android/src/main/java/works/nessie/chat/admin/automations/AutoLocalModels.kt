package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import works.nessie.ui.NessieTone

/** The computer a batch job's local model runs on, with its controls (`useInferenceHosts`, for one host). */
internal class AutoLocalModels(private val session: AdminSession) {
    private var hosts by mutableStateOf<AutoValue?>(null)
    private var computers by mutableStateOf(emptyList<AutoValue>())
    private var failed by mutableStateOf(false)
    private var busy by mutableStateOf(false)
    private var problem by mutableStateOf<String?>(null)
    private var disconnecting by mutableStateOf(false)

    suspend fun load() {
        try {
            computers = session.autoRead("/api/v1/executors").items
        } catch (stopped: CancellationException) {
            throw stopped
        } catch (_: Exception) {
            // The host then goes by the name it gave itself.
        }
        try {
            hosts = session.autoRead("/api/v1/inference/local/hosts")
            failed = false
        } catch (stopped: CancellationException) {
            throw stopped
        } catch (_: Exception) {
            failed = true
        }
    }

    private fun act(
        host: String, action: String, failure: String, body: AutoValue = autoObject(), done: () -> Unit = {},
    ) {
        if (busy) return
        busy = true
        problem = null
        autoLaunch {
            try {
                session.autoSend("POST", "/api/v1/inference/local/hosts/" + segment(host) + "/" + action, body)
                done()
                load()
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (_: Exception) {
                problem = failure
            } finally {
                busy = false
            }
        }
    }

    private fun paused(host: AutoValue): Boolean =
        host["resource"]["paused"].let { if (it.isNull) host["paused"].yes else it.yes }

    private fun AutoLines.words(host: AutoValue): String = when {
        host["status"].text == "revoked" -> adminText("settingsConnections.localInference.host.revoked")
        host["status"].text == "needs_rebinding" ->
            adminText("settingsConnections.localInference.host.needsRebinding")
        host["resource"]["healthReason"].text == "termination_uncertain" ->
            adminText("settingsConnections.localInference.host.terminationUncertain")
        paused(host) -> adminText("settingsConnections.localInference.host.paused")
        host["availability"].text == "offline" -> adminText("settingsConnections.localInference.host.offline")
        host["availability"].text != "online" -> adminText("settingsConnections.localInference.host.unknown")
        host["models"].items.isEmpty() -> adminText("settingsConnections.localInference.host.onlineNoModels")
        else -> adminText("settingsConnections.localInference.host.onlineReady")
    }

    private fun AutoLines.name(host: AutoValue): String {
        if (host["transport"].text == "desktop") return adminText("settingsConnections.localOllama.desktopLabel")
        val computer = computers.firstOrNull { it.id == host["executorId"].text }?.get("label")?.text.orEmpty()
        return computer.ifEmpty { host["displayLabel"].text }
    }

    private fun AutoLines.availability(host: AutoValue): String = when (host["availability"].text) {
        "online" -> adminText("settingsConnections.localInference.host.onlineLabel")
        "offline" -> adminText("settingsConnections.localInference.host.offlineLabel")
        else -> adminText("settingsConnections.localInference.host.unknownLabel")
    }

    private fun host(id: String): AutoValue? = hosts?.get("hosts")?.items?.firstOrNull {
        it.id == id && it["role"].text == "local_weights"
    }

    fun items(lines: AutoLines, hostId: String): Unit = with(lines) {
        if (failed) {
            notice("local-error", adminText("settingsConnections.localInference.host.loadFailed"), NessieTone.Danger)
            return@with button("local-retry", adminText("common.retry")) { autoLaunch { load() } }
        }
        if (hosts == null) return@with loading("local-loading")
        val host = host(hostId)
            ?: return@with empty("local-empty", adminText("taskSets.detail.processorUnavailable"))
        val revoked = host["status"].text == "revoked"
        val stopped = paused(host)
        row("host", Auto.joined(name(host), availability(host)), words(host))
        val executor = host["executorId"].text
        if (host["transport"].text == "executor" && executor.isNotEmpty()) {
            button("host-computer", adminText("settingsConnections.localInference.openComputer")) {
                session.open("/admin/computers/" + segment(executor))
            }
        }
        if (!revoked) {
            val failure = adminText("settingsConnections.localInference.host.actionFailed")
            val label = if (stopped) {
                adminText("settingsConnections.localInference.host.resume")
            } else {
                adminText("settingsConnections.localInference.host.pause")
            }
            val held = host["resource"]["healthReason"].text == "termination_uncertain"
            button("host-pause", label, disabled = busy || held) {
                act(hostId, if (stopped) "resume" else "pause", failure)
            }
        }
        button("host-revoke", adminText("settingsConnections.localInference.host.disconnect"), danger = true,
            disabled = busy || revoked) { disconnecting = true }
        if (host["resource"].isObject) {
            val failure = adminText("settingsConnections.localInference.host.capacityFailed")
            select("host-capacity", adminText("settingsConnections.localInference.requestsAtOnce"),
                host["resource"]["capacity"].count.toString(), (1..16).map { "$it" to "$it" }) { next ->
                act(hostId, "capacity", failure, autoObject("capacity" to (next.toIntOrNull() ?: 1)))
            }
            notice("host-capacity-help", adminText("settingsConnections.localInference.host.sharedCapacity"))
        }
        if (!disconnecting) problem?.let { notice("local-problem", it, NessieTone.Danger) }
    }

    fun sheet(hostId: String): AutoSheet? {
        if (!disconnecting || host(hostId).let { it == null || it["status"].text == "revoked" }) return null
        val close: () -> Unit = { if (!busy) disconnecting = false }
        val title = session.adminText("settingsConnections.localInference.host.disconnectTitle")
        return session.autoSheet(title, busy, close) {
            notice("warning", adminText("settingsConnections.localInference.host.disconnectBody"), NessieTone.Warning)
            problem?.let { notice("failure", it, NessieTone.Danger) }
            val failure = adminText("settingsConnections.localInference.host.actionFailed")
            button("confirm", adminText("settingsConnections.localInference.host.disconnect"), danger = true,
                disabled = busy) { act(hostId, "revoke", failure) { disconnecting = false } }
            button("cancel", adminText("common.cancel"), disabled = busy, run = close)
        }
    }
}
