package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private const val cardActionFailure = "Could not complete this action. Check the details and try again."

@Composable
internal fun CardRun(card: ConversationCard, part: String) {
    val pointer = card.data(part)
    val t = card.t
    val actions = rememberActions()
    var done by remember { mutableStateOf(false) }
    if (part == "WorkflowRun") {
        val run = segment(pointer.text("workflowRunId"))
        val status = pointer.text("status")
        if (status !in setOf("failed", "completed")) return
        val path = "/api/v1/workflows/workflow-runs/$run"
        val live = readPage(path, actions.version) { card.session.get(path) }
        val admin = cardViewerAdmin(card)
        NessieCard {
            NessieCardHeader(t(if (status == "failed") "Failed" else "Completed"))
            if (done) NessieText(t("Run retried"))
            else if (status == "failed" && admin == true && live.value?.obj("run")?.text("status") == "failed") {
                NessieButton(t("Retry"), enabled = actions.busy == null, onClick = {
                    actions.submit("retry", t("Could not retry the run")) {
                        card.session.post("$path/retry", JSONObject())
                        done = true
                        card.refresh()
                    }
                })
            }
            CardLink(card.session, t("View run"), cardQuery("/admin/automations", "tab" to "workflows",
                "installation" to pointer.text("installationId"), "run" to pointer.text("workflowRunId")))
            actions.error?.let { NessieErrorState(it) }
        }
        return
    }
    val continuing = part == "ContinueRun"
    if (!continuing && !pointer.optBoolean("restartable")) return
    val run = pointer.text("runId")
    if (!Regex("[A-Za-z0-9_-]{1,100}").matches(run)) return
    val verb = if (continuing) "continue" else "restart"
    NessieCard {
        if (done) NessieText(t(if (continuing) "Run continued" else "Run restarted"))
        else NessieButton(t(if (continuing) "Continue" else "Restart"), enabled = actions.busy == null,
            onClick = {
                actions.submit(verb, t(cardActionFailure)) {
                    card.session.post("/api/v1/agents/runs/${segment(run)}/$verb", JSONObject())
                    done = true
                    card.refresh()
                }
            })
        actions.error?.let { NessieErrorState(it) }
    }
}

@Composable
private fun cardViewerAdmin(card: ConversationCard): Boolean? {
    val read = readPage(card.session.route.owner, 0) { card.session.get("/api/auth/me") }
    val viewer = read.value ?: return null
    return viewer.obj("user").cardStrings("roleIds").any { it in setOf("owner", "admin") }
}

@Composable
internal fun CardConnect(card: ConversationCard, part: String) {
    val data = card.data(part)
    val t = card.t
    when (part) {
        "ConnectEmail" -> {
            val team = data.text("scope") == "team"
            val admin = if (team) cardViewerAdmin(card) else true
            val title = t(if (team) "Connect shared email securely" else "Connect email securely")
            NessieCard {
                NessieCardHeader(title, eyebrow = t("Email account"))
                NessieText(t("Start with the address. Nessie will find the provider and use the safest available connection method."))
                if (admin == true) {
                    CardLink(card.session, t(if (team) "Connect shared email" else "Connect email"),
                        if (team) "/admin/email-addresses/new" else "/mail")
                } else if (admin == false) {
                    NessieNotice(t("Only a team owner or admin can connect shared email. Ask one of them to do it."))
                }
            }
        }
        "Permissions" -> {
            val google = data.text("kind") == "google_scope_request"
            val prefix = if (google) "googleCapability." else "microsoftCapability."
            val capability = prefix + data.text("capabilityId")
            val labelKey = "$capability.label"
            val label = t(labelKey)
            if (label == labelKey) return
            val connect = data.text("remedy") == "connect"
            NessieCard {
                val status = when {
                    !connect -> "Permission needed"
                    google -> "Google account needed"
                    else -> "Microsoft account needed"
                }
                NessieCardHeader(label, eyebrow = t(status))
                CardText(t("$capability.description"))
                val remedy = when {
                    google && connect -> "Connect Google"
                    google -> "Manage Google services"
                    connect -> "Connect Microsoft"
                    else -> "Manage Microsoft 365"
                }
                CardLink(card.session, t(remedy),
                    if (google) "/settings/google" else "/admin/apps/integrations/microsoft-365")
            }
        }
        "ConnectComms" -> {
            val browser = LocalUriHandler.current
            val actions = rememberActions()
            val path = "/api/v1/comms/connections"
            val providers = data.cardStrings("providers").distinct().filter {
                it in setOf("slack", "google", "microsoft")
            }.ifEmpty { listOf("slack", "google") }
            CardRead(card, path, actions) { wire ->
                LaunchedEffect(actions.version) {
                    delay(10_000)
                    if (card.session.active() && actions.busy == null) actions.refresh()
                }
                NessieCard {
                    NessieCardHeader(t("Connect your communication accounts"), eyebrow = t("Connected accounts"))
                    NessieText(t("Communication account connection details"))
                    providers.forEach { provider ->
                        val title = t(when (provider) {
                            "slack" -> "Connect Slack"
                            "google" -> "Connect Gmail"
                            else -> "Connect Microsoft"
                        })
                        val account = wire.obj("data").rows("connections").firstOrNull {
                            it.text("provider") == provider && it.text("status") == "active"
                        }
                        if (account != null) NessieListRow(t("Connected"), subtitle = account.text("externalUserId"))
                        else if (provider == "google") CardLink(card.session, title, "/settings/google")
                        else NessieButton(title, enabled = actions.busy == null, onClick = {
                            actions.submit(provider, t("Could not start the connection. Please try again.")) {
                                val result = card.session.post("$path/$provider/start", JSONObject())
                                val url = cardExternalUrl(result.text("authorizeUrl"))
                                    ?.takeIf { it.startsWith("https://", ignoreCase = true) }
                                    ?: throw PageFailure("INVALID_AUTHORIZATION_URL")
                                browser.openUri(url)
                            }
                        })
                    }
                }
            }
        }
    }
}

@Composable
internal fun CardAppSetup(card: ConversationCard) {
    val id = segment(card.data("AppSetup").obj("card").text("requestId"))
    if (id.isEmpty()) return
    val actions = rememberActions()
    val t = card.t
    val browser = LocalUriHandler.current
    val path = "/api/v1/integrations/agent-app-connection-requests/$id"
    var candidate by remember(id) { mutableStateOf<JSONObject?>(null) }
    fun submit(step: String, body: JSONObject, success: () -> Unit = {}) {
        actions.submit(step, t(cardActionFailure)) {
            val result = card.session.post("$path/$step", body)
            if (result.text("status") == "authorize") {
                val url = cardExternalUrl(result.text("authorizationUrl"))
                    ?.takeIf { it.startsWith("https://", ignoreCase = true) }
                    ?: throw PageFailure("INVALID_AUTHORIZATION_URL")
                browser.openUri(url)
            }
            success()
            actions.refresh()
            card.refresh()
        }
    }
    CardRead(card, path, actions) { wire ->
        val request = wire.obj("data")
        if (request.text("requestId") != id) return@CardRead
        val status = request.text("status")
        val busy = actions.busy != null
        LaunchedEffect(status, actions.version, busy) {
            if (status == "connecting" && !busy) {
                delay(2_500)
                if (card.session.active()) actions.refresh()
            }
        }
        val capabilities = request.obj("actions")
        val selected = request.obj("selected")
        NessieCard {
            NessieCardHeader(t(if (request.isNull("recovery")) "Connect an app" else "Recover app access"),
                status = t(when (status) {
                    "awaiting_grant" -> "Needs permission"
                    "awaiting_scope_upgrade" -> "Needs a wider scope"
                    "connecting" -> "Signing in"
                    "expired" -> "Expired"
                    "failed" -> "Could not connect"
                    "needs_secret" -> "Needs an API key"
                    "needs_client" -> "Needs your API app"
                    "ready" -> "Connected"
                    "selecting_resources" -> "Choose what to connect"
                    "cancelled" -> "Cancelled"
                    "superseded" -> "Replaced by a newer request"
                    else -> "Ready to connect"
                }))
            CardText(request.obj("agent").text("name"))
            CardText(request.obj("scope").text("label"))
            if (status == "awaiting_grant") CardLink(card.session, t("Manage app access"), "/admin/apps")
            if (status == "connecting") {
                NessieText(t("Finish signing in in your browser, then come back here."))
                NessieButton(t("Try again"), enabled = !busy, onClick = actions::refresh)
            }
            if (status == "selecting_resources") request.rows("resources").forEach { resource ->
                NessieButton(resource.text("label"), enabled = !busy, onClick = {
                    submit("resource", cardJson("resourceId" to resource.id))
                })
            }
            if (capabilities.optBoolean("resume") || request.text("action") == "resume") {
                NessieButton(t("Resume and catch up"), enabled = !busy,
                    onClick = { submit("resume", JSONObject()) })
            }
            val pending = candidate
            when {
                status == "needs_secret" || status == "needs_client" -> {
                    val app = request.rows("candidates").firstOrNull {
                        it.text("catalogEntryId") == request.text("selectedCatalogEntryId")
                    } ?: request.rows("candidates").firstOrNull() ?: selected
                    CardConnectionForm(card, status, app, request, busy) { body, clear ->
                        submit(if (status == "needs_secret") "secret" else "client", body, clear)
                    }
                }
                pending != null -> CardConnectionForm(card, "begin", pending, request, busy) { body, clear ->
                    submit("begin", body) { clear(); candidate = null }
                }
                else -> request.rows("candidates").forEach { entry ->
                    val app = entry.text("displayName")
                    val trust = entry.text("trust")
                    NessieCardHeader(app, status = t(when (trust) {
                        "blocked" -> "Blocked"
                        "reviewed" -> "Reviewed by Nessie"
                        "made" -> "Made by Nessie"
                        else -> "Not reviewed"
                    }))
                    CardText(entry.text("description"))
                    if (trust != "blocked") {
                        val integration = entry.text("integrationPath")
                        val label = t("Connect %@", app)
                        val appPath = cardAppPath(integration)
                        if (appPath != null) {
                            CardLink(card.session, label, appPath)
                        } else if (request.text("action") in setOf("begin", "reconnect")) {
                            NessieButton(label, enabled = !busy, onClick = {
                                if (entry.rows("connectionFields").isNotEmpty() &&
                                    (entry.text("authMethod") == "oauth2" || entry.optBoolean("fieldsBeforeConnect"))) {
                                    candidate = entry
                                } else submit("begin", cardJson("catalogEntryId" to entry.text("catalogEntryId")))
                            })
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CardConnectionForm(
    card: ConversationCard, step: String, app: JSONObject, request: JSONObject, busy: Boolean,
    send: (JSONObject, () -> Unit) -> Unit,
) {
    val t = card.t
    val fields = app.rows("connectionFields")
    val requestId = request.text("requestId")
    val values = remember(requestId, step, app.text("catalogEntryId")) { mutableStateMapOf<String, String>() }
    var clientId by remember(requestId, step) { mutableStateOf("") }
    var secret by remember(requestId, step) { mutableStateOf("") }
    fields.forEach { field ->
        val key = field.text("key")
        NessieTextField(values[key].orEmpty(), { values[key] = it }, field.text("label"),
            isSecure = field.optBoolean("secret"), enabled = !busy)
    }
    if (step == "needs_client") {
        CardText(request.text("redirectUri"))
        NessieTextField(clientId, { clientId = it }, t("Client ID"), enabled = !busy)
    }
    if (step != "begin") {
        NessieTextField(secret, { secret = it }, t(if (step == "needs_client") "Client secret" else "API key"),
            isSecure = true, enabled = !busy)
    }
    val valid = fields.all { !it.optBoolean("required") || !values[it.text("key")].isNullOrBlank() } &&
        (step == "begin" || secret.isNotBlank()) && (step != "needs_client" || clientId.isNotBlank())
    NessieButton(t("Connect %@", app.text("displayName")), enabled = !busy && valid, onClick = {
        val body = JSONObject()
        if (fields.isNotEmpty()) body.put("connectionFields", JSONObject(values.toMap()))
        when (step) {
            "begin" -> body.put("catalogEntryId", app.text("catalogEntryId"))
            "needs_secret" -> body.put("secret", secret)
            else -> body.put("clientId", clientId).put("clientSecret", secret)
        }
        send(body) { secret = ""; clientId = ""; values.clear() }
    })
}
