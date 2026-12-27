package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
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
                    try {
                        card.session.post("/api/v1/agents/runs/${segment(run)}/$verb", JSONObject())
                    } catch (failure: PageFailure) {
                        if (!continuing || failure.detail?.text("code") != "RUN_CHECKPOINT_CONSUMED") throw failure
                    }
                    done = true
                    card.refresh()
                }
            })
        actions.error?.let { NessieErrorState(it) }
    }
}

@Composable
internal fun cardViewerAdmin(card: ConversationCard): Boolean? {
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
                NessieText(t("Start with the address. Nessie will find the provider " +
                    "and use the safest available connection method."))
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
            val provider = if (google) "google" else "microsoft"
            val authorized = if (connect) LocalClientsAccountAuthorization.current else null
            val actions = rememberActions()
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
                if (!connect) {
                    CardLink(card.session, t(remedy),
                        if (google) "/settings/google" else "/admin/apps/integrations/microsoft-365")
                } else {
                    // The connect remedy asks the provider for exactly the permission the card names.
                    NessieButton(t(remedy), enabled = actions.busy == null && authorized != null, onClick = {
                        val host = authorized ?: return@NessieButton
                        actions.submit(provider, card.session.copy.text("Connections", "permissions.requestError")) {
                            val state = UUID.randomUUID().toString()
                            val body = JSONObject()
                                .put("capabilities", JSONArray(listOf(data.text("capabilityId"))))
                                .put("nativeReturn", JSONObject().put("app", host.app)
                                    .put("transport", "session").put("state", state))
                            val result = card.session.post("/api/v1/comms/connections/$provider/start", body)
                            val uri = Uri.parse(result.text("authorizeUrl"))
                            check(uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.userInfo == null)
                            val callback = Uri.parse(host.authenticate(uri.toString(), state) ?: return@submit)
                            check(AccountConnections.callbackValid(callback, host.scheme, provider, state))
                        }
                    })
                }
            }
        }
        "ConnectComms" -> {
            val browser = LocalUriHandler.current
            val actions = rememberActions()
            var pickerProvider by remember { mutableStateOf<String?>(null) }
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
                        else if (provider in setOf("google", "microsoft")) {
                            // Google and Microsoft choose their permissions in the native picker;
                            // only Slack starts directly, it has no capability catalog.
                            NessieButton(title, enabled = actions.busy == null,
                                onClick = { pickerProvider = provider })
                        } else NessieButton(title, enabled = actions.busy == null, onClick = {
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
            pickerProvider?.let { provider ->
                AccountCapabilityPicker(card.session, provider, actions = actions, onFinished = {
                    pickerProvider = null
                    actions.refresh()
                }, onClose = { pickerProvider = null })
            }
        }
    }
}
