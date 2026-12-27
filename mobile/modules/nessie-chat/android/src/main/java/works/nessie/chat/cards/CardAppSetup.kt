package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/* The app setup card: the message holds a request id, the viewer-scoped presenter says what can be pressed. */

private const val SHOPIFY_ADMIN_CATALOG = "15c8ce94-3c9b-42a0-9edc-258acbf35197"
private const val ODOO_CATALOG = "b0c7e6d2-7e2a-4f1a-9c3e-000000000005"
private val FIXABLE_FAILURES = mapOf(
    "oauth_invalid_client" to "%@ did not accept that client ID and secret.",
    "oauth_redirect_mismatch" to
        "The redirect URI in your %@ app does not match. Copy the one below into it, then try again.",
    "oauth_access_denied" to "The connection was cancelled in %@.",
    "oauth_no_organisation" to "No organisation was chosen in %@.",
    "oauth_probe_failed" to
        "Sign-in finished, but %@ could not verify the connection. Check the account and try again.",
)

@Composable
internal fun CardAppSetup(card: ConversationCard) {
    val id = segment(card.data("AppSetup").obj("card").text("requestId"))
    if (id.isEmpty()) return
    val t = card.t
    val actions = rememberActions()
    val path = "/api/v1/integrations/agent-app-connection-requests/$id"
    val read = readPage(card.session.route.owner to path, actions.version) { card.session.get(path) }
    val request = read.value?.takeIf { it.text("requestId") == id }
    LaunchedEffect(request?.text("status"), actions.version, actions.busy) {
        if (request?.text("status") == "connecting" && actions.busy == null) {
            delay(2_500)
            if (card.session.active()) actions.refresh()
        }
    }
    if (read.failed) {
        NessieErrorState(t("App connection details are unavailable."), onRetry = actions::refresh,
            layout = NessieStateLayout.Inline)
        return
    }
    if (request == null) {
        if (read.loading) NessieSpinner(label = t("Loading…"))
        return
    }
    NessieCard { AppSetupBody(card, request, path, actions, read.loading) }
}

@Composable
private fun AppSetupBody(
    card: ConversationCard, request: JSONObject, path: String, actions: PageActions, refreshing: Boolean,
) {
    val t = card.t
    val browser = LocalUriHandler.current
    val requestId = request.text("requestId")
    val status = request.text("status")
    val action = request.text("action")
    val failureCode = request.text("failureCode")
    val failure = FIXABLE_FAILURES[failureCode]
    val redirect = request.text("redirectUri")
    val agent = request.obj("agent").text("name")
    val candidates = request.rows("candidates")
    val chosen = candidates.firstOrNull {
        it.text("catalogEntryId") == request.text("selectedCatalogEntryId")
    }
    val selected = chosen ?: candidates.firstOrNull()
    val app = selected?.text("displayName").orEmpty()
    val selectedFields = selected?.rows("connectionFields").orEmpty()
    val lead = chosen ?: candidates.firstOrNull { it.text("trust") == "made" } ?: candidates.firstOrNull()
    var showOthers by remember(requestId) { mutableStateOf(false) }
    var signInFor by remember(requestId) { mutableStateOf("") }
    val signInValues = remember(requestId) { mutableStateMapOf<String, String>() }
    var refused by remember(requestId) { mutableStateOf<Map<String, String>?>(null) }
    // The last step stays visible during the read after a write, but may no longer be allowed.
    val busy = actions.busy != null || refreshing

    fun post(step: String, body: JSONObject, fields: List<JSONObject> = emptyList(), name: String = "") {
        refused = null
        val failed = t(if (request.isNull("recovery")) {
            "The connection did not finish. Open Apps to review the available connection."
        } else {
            "The action did not finish. Your routines remain paused; check the connection and try again."
        })
        actions.submitRecovering(step, { error ->
            refused = connectionRefusals(t, error, fields, name)
            actions.refresh()
            // A refused field says why beside itself; an empty message draws nothing.
            if (refused == null) failed else ""
        }) {
            val result = card.session.post("$path/$step", body)
            signInFor = ""
            if (result.text("status") == "authorize") {
                val url = cardExternalUrl(result.text("authorizationUrl"))
                    ?.takeIf { it.startsWith("https://", ignoreCase = true) }
                    ?: throw PageFailure("INVALID_AUTHORIZATION_URL")
                browser.openUri(url)
            }
            actions.refresh()
            card.refresh()
        }
    }

    AppSetupHeader(t, request)
    CardText(appSetupDetail(t, request, selected, agent).orEmpty())
    AppRecovery(t, request.optJSONObject("recovery"))
    actions.error?.takeIf(String::isNotEmpty)?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    if (failure != null) NessieNotice(t(failure, app), tone = NessieTone.Danger)
    // A mismatch is fixed before trying again, so its value sits above the app's Try again.
    if (status != "needs_client" && failureCode == "oauth_redirect_mismatch") CardRedirectUri(t, redirect)
    val shown = if (showOthers) listOfNotNull(lead) + candidates.filter { it !== lead } else listOfNotNull(lead)
    shown.forEach { candidate ->
        AppCandidate(card, candidate, action, failure != null, busy, actions.busy == "begin") {
            val entry = candidate.text("catalogEntryId")
            // A sign-in or a server at the person's own address needs to know where first.
            if (action == "begin" && candidate.rows("connectionFields").isNotEmpty() &&
                (candidate.text("authMethod") == "oauth2" || candidate.optBoolean("fieldsBeforeConnect"))) {
                refused = null
                signInFor = entry
            } else post("begin", cardJson("catalogEntryId" to entry))
        }
    }
    if (candidates.size > 1 && !showOthers) {
        NessieButton(t("Third-party apps that might help us get there"), onClick = { showOthers = true })
    }
    candidates.firstOrNull { it.text("catalogEntryId") == signInFor }?.takeIf { action == "begin" }?.let { target ->
        val fields = target.rows("connectionFields")
        val name = target.text("displayName")
        AppSignInFields(t, name, fields, signInValues, refused, busy) { values ->
            post("begin", cardJson("catalogEntryId" to target.text("catalogEntryId"),
                "connectionFields" to JSONObject(values)), fields, name)
        }
    }
    if (status == "needs_client") {
        CardRedirectUri(t, redirect)
        AppClientForm(t, requestId, app, agent, selectedFields, signInValues.toMap(), refused, busy) {
            clientId, secret, values ->
            val body = cardJson("clientId" to clientId, "clientSecret" to secret)
            if (selectedFields.isNotEmpty()) body.put("connectionFields", JSONObject(values))
            post("client", body, selectedFields, app)
        }
    }
    if (status == "selecting_resources" && request.rows("resources").isNotEmpty()) {
        NessieText(t("Choose which organisation %@ should work in.", agent))
        request.rows("resources").forEach { resource ->
            NessieButton(resource.text("label"), enabled = !busy, fullWidth = true,
                onClick = { post("resource", cardJson("resourceId" to resource.id)) })
        }
    }
    if (action == "resume") {
        NessieButton(t(if (actions.busy == "resume") "Resuming…" else "Resume and catch up"), enabled = !busy,
            variant = NessieButtonVariant.Primary, onClick = { post("resume", JSONObject()) })
    }
    if (status == "needs_secret") {
        if (selected?.text("catalogEntryId") == ODOO_CATALOG) {
            CardText(t("Connect to Odoo with an API key"))
            CardLink(card.session, t("Read the full guide"), "https://nessie.works/docs/mcp#odoo")
        }
        val initial = if (selected?.optBoolean("fieldsBeforeConnect") == true) signInValues.toMap() else emptyMap()
        AppKeyForm(t, requestId, selectedFields, app, initial, refused, busy) { secret, values ->
            val body = cardJson("secret" to secret)
            if (selectedFields.isNotEmpty()) body.put("connectionFields", JSONObject(values))
            post("secret", body, selectedFields, app)
        }
    }
    if (status == "connecting") NessieText(t("Finish signing in in your browser, then come back here."))
    if (status == "awaiting_grant") CardLink(card.session, t("Manage app access"), "/admin/apps")
    if (status == "failed" && failureCode.isNotEmpty() && failure == null) {
        var expanded by remember { mutableStateOf(false) }
        NessieDisclosure(t("Connection details"), expanded, { expanded = it }) { NessieText(failureCode) }
    }
}

@Composable
private fun AppSetupHeader(t: PageCopy, request: JSONObject) {
    val status = request.text("status")
    val label = when (status) {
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
    }
    val tone = when (status) {
        "failed" -> NessieTone.Danger
        "ready" -> NessieTone.Success
        "awaiting_grant", "awaiting_scope_upgrade", "needs_secret", "needs_client", "selecting_resources" ->
            NessieTone.Warning
        "cancelled", "expired", "superseded" -> NessieTone.Neutral
        else -> NessieTone.Accent
    }
    NessieCardHeader(t(if (request.isNull("recovery")) "Connect an app" else "Recover app access"),
        status = t(label), tone = tone)
    val scope = request.optJSONObject("scope")?.text("label").orEmpty().ifEmpty { t("No scope selected") }
    CardText(t("For %1\$@ · %2\$@", request.obj("agent").text("name"), scope), color = NessieColorRole.InkMuted)
}

private fun appSetupDetail(t: PageCopy, request: JSONObject, selected: JSONObject?, agent: String): String? {
    val sent = request.text("detail")
    if (sent.isNotEmpty()) return sent
    val app = selected?.text("displayName").orEmpty()
    val failureCode = request.text("failureCode")
    return when (request.text("status")) {
        "offered" -> null
        "expired" -> t("This connection request expired before an app was selected.")
        "needs_secret" -> t(if (selected?.rows("connectionFields").isNullOrEmpty()) {
            "%@ needs an API key. Enter it below; Nessie checks it before saving."
        } else {
            "%@ needs its address and an API key. Enter them below; Nessie checks them before saving."
        }, app)
        "needs_client" -> when {
            selected?.text("catalogEntryId") == SHOPIFY_ADMIN_CATALOG ->
                t("Enter the client ID and client secret from your app’s Settings in the Shopify Dev Dashboard.")
            request.optBoolean("serviceAccount") -> t("Set up a service account in %@", app)
            else -> t("Register a web app in %@", app)
        }
        "failed" -> when {
            failureCode == "oauth_probe_failed" -> null
            failureCode in FIXABLE_FAILURES -> t("The connection did not finish.")
            else -> t("The connection did not finish. Open Apps to review the available connection.")
        }
        "ready" -> t("%@ can now use the approved app access.", agent)
        else -> t("This connection request is being updated.")
    }
}

@Composable
private fun AppRecovery(t: PageCopy, recovery: JSONObject?) {
    if (recovery == null) return
    CardText(if (!recovery.isNull("resumedAt")) {
        t("Routines resumed. One catch-up has been queued for each.")
    } else {
        t("Connection failed at %1\$@. Paused routines: %2\$lld. Reconnecting leaves them paused until you resume.",
            t.date(recovery.text("failedAt")), recovery.optInt("pausedRoutineCount"))
    })
}

/** The app's mark, served by Nessie and read with the session, or its initials when it has none. */
@Composable
private fun AppCandidateIcon(session: PageSession, name: String, path: String) {
    val cache = LocalTranscriptPictures.current ?: rememberPictures(session)
    // A missing address is JSON null, which reads as empty.
    val picture = rememberPersonPicture(cache, listOfNotNull(path.takeIf { it.startsWith("/api/") }))
    NessieAvatar(name, image = menuPicture(picture), size = NessieAvatarSize.Lg, shape = NessieAvatarShape.Tile)
}

@Composable
private fun AppCandidate(
    card: ConversationCard, candidate: JSONObject, action: String, failed: Boolean, busy: Boolean, starting: Boolean,
    connect: () -> Unit,
) {
    val t = card.t
    val name = candidate.text("displayName")
    val trust = candidate.text("trust")
    val integration = cardAppPath(candidate.text("integrationPath"))
    NessieInset {
        val trustLabel = t(when (trust) {
            "blocked" -> "Blocked"
            "reviewed" -> "Reviewed by Nessie"
            "made" -> if (integration != null) "Built into Nessie" else "Made by Nessie"
            else -> "Not reviewed"
        })
        Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            AppCandidateIcon(card.session, name, candidate.text("iconUrl"))
            Box(Modifier.weight(1f)) { NessieCardHeader(name, status = trustLabel) }
        }
        CardText(candidate.text("shortDescription"), color = NessieColorRole.InkMuted)
        if (trust == "notReviewed") {
            CardText(t("Nessie hasn’t checked this app. Connect it only if you trust who made it."))
        }
        val auth = t(when (candidate.text("authMethod")) {
            "oauth2" -> "Sign-in required"
            "none" -> "No sign-in required"
            else -> "API key required"
        })
        val count = if (candidate.isNull("capabilityCount")) null
        else t("%lld capabilities", candidate.optInt("capabilityCount"))
        CardText(listOfNotNull(auth, count).joinToString(" · "), color = NessieColorRole.InkMuted)
        if (action != "begin" && action != "reconnect") return@NessieInset
        if (integration != null) {
            CardLink(card.session, t("Connect %@", name), integration)
            CardText(t("Opens its page in Nessie, where you connect it."), color = NessieColorRole.InkMuted)
        } else {
            val title = when {
                starting -> t("Starting sign-in…")
                failed -> t("Try again")
                action == "reconnect" -> t("Reconnect %@", name)
                else -> t("Connect %@", name)
            }
            NessieButton(title, onClick = connect, variant = NessieButtonVariant.Primary,
                enabled = !busy && trust != "blocked")
        }
    }
}
