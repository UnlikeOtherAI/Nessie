package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private const val kelpie = "/api/v1/integrations/kelpie"

private fun browserOperation(code: String) = when (code) {
    "present" -> "Open browser window"
    "tabs" -> "List tabs"
    "open" -> "Open a page"
    "navigate" -> "Navigate"
    "snapshot" -> "Read a page"
    "click" -> "Click"
    "type" -> "Type"
    "scroll" -> "Scroll"
    "back" -> "Go back"
    "forward" -> "Go forward"
    "reload" -> "Reload"
    "extract" -> "Extract with local AI"
    else -> "Browser"
}

private fun browserStatus(code: String) = when (code) {
    "standby" -> "Available to open"
    "ready" -> "Ready"
    "paused" -> "Paused"
    "signed_out" -> "Signed out"
    "offline" -> "Offline"
    else -> "Disconnected"
}

internal fun browserAvailable(status: String) = status == "standby" || status == "ready"

@Composable
internal fun ConversationBrowser(
    session: PageSession, thread: String, current: String?, choose: (JSONObject?) -> Unit, close: () -> Unit,
) {
    val copy = session.copy
    val actions = rememberActions()
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(thread) {
        while (true) { delay(5000); tick++ }
    }
    val devices = readPage("devices", tick + actions.version) { session.page("$kelpie/devices").rows("data") }
    val jobs = readPage(thread, tick + actions.version) {
        session.page("$kelpie/jobs?threadId=${segment(thread)}").rows("data")
    }
    NessieSheet(copy("Choose a browser"), true, { if (actions.busy == null) close() }) {
        NessieText(copy("Choose the browser for messages you send in this conversation. The agent can control its visible tabs; local extraction needs a ready text model."))
        if (devices.failed || jobs.failed) NessieErrorState(copy("Could not load your browsers. Try again."),
            onRetry = actions::refresh, layout = NessieStateLayout.Inline)
        if (devices.loading && devices.value == null) NessieSpinner(label = copy("Loading…"))
        if (devices.value?.isEmpty() == true) {
            NessieNotice(copy("Sign in to Nessie on a Mac or Windows PC and leave the app open, or open Kelpie with the same account."))
        }
        if (session.route.nativeBrowserClientId != null) {
            NessieButton(copy("Open browser on this device"), {
                close()
                session.emit("open-browser")
            })
        }
        NessieSection(title = copy("Your browsers")) {
            for (device in devices.value.orEmpty()) {
                val status = device.text("status")
                val selected = current == device.id
                val available = !devices.failed && actions.busy == null && browserAvailable(status)
                val platform = when (val code = device.text("platform")) {
                    "macos" -> "macOS"
                    "windows" -> "Windows"
                    "linux" -> "Linux"
                    "ios" -> "iOS"
                    "android" -> "Android"
                    else -> code
                }
                val localAi = when {
                    device.optBoolean("modelReady") -> "kelpie.aiReady"
                    device.optBoolean("modelInstalled") -> "kelpie.aiLoading"
                    else -> "kelpie.aiAbsent"
                }
                val facts = listOf(platform, copy(browserStatus(status)), copy(localAi)).joinToString(" · ")
                NessieListRow(device.conversationLabel(), subtitle = facts,
                    isSelected = selected, accessory = if (selected) NessieRowAccessory.Check else null,
                    onClick = if (available) ({ choose(device) }) else null)
            }
            if (current != null) NessieListRow(copy("Clear browser choice"), onClick = { choose(null) })
            NessieListRow(copy("Manage your browsers"), accessory = NessieRowAccessory.Chevron, onClick = {
                close()
                session.open("/settings/accounts?tab=browsers")
            })
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (jobs.value?.isEmpty() == true) NessieText(copy("No recent browser activity in this team."))
        if (!jobs.value.isNullOrEmpty()) NessieSection(title = copy("Activity in this conversation")) {
            for (job in jobs.value.orEmpty()) {
                val operation = copy(browserOperation(job.text("operation")))
                val device = devices.value?.firstOrNull { it.id == job.text("deviceId") }
                val state = job.text("state")
                val running = state in listOf("queued", "accepted", "progress")
                val stopping = running && (actions.busy == job.id || job.optBoolean("cancelling"))
                val status = copy(when {
                    stopping -> "Stopping…"
                    state == "queued" -> "Queued"
                    running -> "Working"
                    state == "completed" -> "Completed"
                    state == "failed" -> "Failed"
                    state == "cancelled" -> "Stopped"
                    else -> "Expired"
                })
                NessieListRow(operation, subtitle = device?.conversationLabel() ?: copy("Browser"), meta = status)
                if (running) NessieButton(copy("Stop %@", operation), {
                    actions.submit(job.id, copy("Could not complete this action. Try again.")) {
                        session.exchange("$kelpie/jobs/${segment(job.id)}", "DELETE")
                        actions.refresh()
                    }
                }, enabled = !stopping && !jobs.failed && actions.busy == null)
            }
        }
    }
}
