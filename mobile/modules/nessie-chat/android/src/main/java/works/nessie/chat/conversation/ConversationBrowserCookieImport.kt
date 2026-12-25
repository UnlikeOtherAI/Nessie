package works.nessie.chat

import androidx.compose.runtime.*
import java.net.URI
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val IMPORTS = "/api/v1/executors/browser-cookie-imports"

/** Only whole origins go out: HTTPS, no port, no path, no sign-in in the address. */
private fun exactOrigins(value: String): List<String> = value.split('\n', ',').map { it.trim() }.filter { entry ->
    val address = runCatching { URI(entry) }.getOrNull()
    val host = address?.host
    address?.scheme == "https" && !host.isNullOrEmpty() && entry == "https://$host"
}

/**
 * Bringing chosen Chrome sign-ins into a private agent's browser. The person names their computer and the exact
 * sites; Chrome then asks for its own consent on that computer. A request lives five minutes.
 */
@Composable
internal fun BrowserCookieImport(
    session: PageSession, agent: JSONObject, thread: String, isPresented: Boolean, close: () -> Unit,
) {
    val copy = session.copy
    val actions = rememberActions()
    var computers by remember(agent.id) { mutableStateOf(emptyList<JSONObject>()) }
    var computer by remember(agent.id) { mutableStateOf<String?>(null) }
    var sites by remember(agent.id) { mutableStateOf("") }
    var request by remember(agent.id) { mutableStateOf<JSONObject?>(null) }
    var unread by remember(agent.id) { mutableStateOf(false) }
    val id = request?.id.orEmpty()
    val active = request?.text("state") in setOf("pending", "importing")
    val origins = exactOrigins(sites)
    LaunchedEffect(isPresented) {
        if (!isPresented) return@LaunchedEffect
        unread = !succeeded {
            computers = session.page("/api/v1/executors").rows("data")
                .filter { it.obj("scope").text("kind") == "private" && it.text("status") == "online" }
        }
    }
    // The computer answers on its own time, so an open request is read again until it settles.
    LaunchedEffect(isPresented, id, active) {
        while (isPresented && active) {
            delay(2000)
            // A failed read leaves the request as it was; the next one answers.
            succeeded { request = session.get("$IMPORTS/${segment(id)}") }
        }
    }
    NessieSheet(copy("Import selected Chrome sign-ins"), isPresented, close, size = NessieSheetSize.Large) {
        NessieText(copy("Chrome asks for its own per-site consent. Nessie never receives your Chrome profile."),
            color = NessieColorRole.InkMuted)
        listOf(
            copy("Destination: %@ in its private home.", agent.text("name")),
            copy("Retention: selected cookies stay in this private browser until you reset or revoke them."),
            copy("Request expiry: five minutes. Only the sites below are offered to Chrome."),
        ).forEach { NessieText(it, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted) }
        NessieFormField(copy("Your computer")) {
            NessieSelect(
                copy("Choose one of your computers"), computer, { computer = it },
                computers.map { NessieOption(it.id, it.text("label")) },
                enabled = !active && computers.isNotEmpty(),
            )
        }
        NessieFormField(copy("Exact HTTPS sites"),
            help = copy("One exact origin per line, up to 20. Redirects and other sites are not selected here.")
        ) {
            NessieTextArea(sites, { sites = it }, "https://accounts.example.com", enabled = !active)
        }
        NessieText(copy("Nessie has not verified the helper yet. After requesting, open the installed Chrome " +
            "extension on this computer. If it is not installed or does not answer, cancel this five-minute " +
            "request and sign in by hand instead."), color = NessieColorRole.InkMuted)
        ImportOutcome(session, request)
        if (unread) NessieNotice(copy("Could not complete this action. Try again."), tone = NessieTone.Danger)
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        if (active) {
            val cancelling = actions.busy == "cancel"
            NessieButton(if (cancelling) copy("Cancelling…") else copy("Cancel import"), {
                actions.submit("cancel", copy("Could not complete this action. Try again.")) {
                    session.exchange("$IMPORTS/${segment(id)}", "DELETE")
                    request = session.get("$IMPORTS/${segment(id)}")
                }
            }, destructive = true, isLoading = cancelling)
        }
        val requesting = actions.busy == "request"
        NessieButton(if (requesting) copy("Requesting…") else copy("Request Chrome import"), {
            actions.submit("request", copy("The import request failed. Check the Chrome helper and try again.")) {
                request = session.post(IMPORTS, cardJson("agentId" to agent.id, "executorId" to computer.orEmpty(),
                    "origins" to JSONArray(origins), "threadId" to thread))
            }
        }, variant = NessieButtonVariant.Primary, isLoading = requesting,
            enabled = computer != null && origins.isNotEmpty() && origins.size <= 20 && !active)
    }
}

@Composable
private fun ImportOutcome(session: PageSession, request: JSONObject?) {
    val copy = session.copy
    val state = request?.text("state") ?: return
    if (state == "pending" || state == "importing") {
        val expires = parseTime(request.text("expiresAt"))?.time ?: return
        var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
        LaunchedEffect(expires) {
            while (true) {
                now = System.currentTimeMillis()
                delay(1000)
            }
        }
        val left = ((expires - now + 999) / 1000).coerceAtLeast(0)
        NessieText(copy("Waiting for Chrome helper · expires in %@.",
            "${left / 60}:${(left % 60).toString().padStart(2, '0')}"))
    }
    if (state == "imported") {
        NessieNotice(copy("Selected Chrome cookies were imported into this private browser."),
            tone = NessieTone.Success)
    }
    if (state == "failed" || state == "unknown") {
        val code = request.text("errorCode")
        NessieNotice(copy("The import did not complete%@. You can refresh after checking the helper.",
            if (code.isEmpty()) "" else copy(" (%@)", code)), tone = NessieTone.Danger)
    }
}
