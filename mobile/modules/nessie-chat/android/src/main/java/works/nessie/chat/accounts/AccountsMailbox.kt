package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Another mailbox for a person. Selecting Team opens the saved account's sharing review once it has connected. */
@Composable
internal fun ClientsAccountsMailbox(session: PageSession, mailboxes: List<JSONObject>, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val urls = LocalUriHandler.current
    val origins = LocalClientMarketingOrigins.current
    var audience by remember { mutableStateOf("personal") }
    var mailbox by remember { mutableStateOf("") }
    var fresh by remember { mutableStateOf(false) }
    /** The address the capability picker offers to fill in; the form keeps the typed one. */
    var pickerHint by remember { mutableStateOf("") }
    var picker by remember { mutableStateOf(false) }
    /** Counts the returns from Google's own sign-in: the form looks the address up again. */
    var returned by remember { mutableIntStateOf(0) }
    val team = audience == "team"
    val review = if (team) "team" else ""
    if (mailboxes.isNotEmpty()) {
        ClientMarketingChoice(label("accounts.add.mailboxLabel"), mailbox, mailboxes.map {
            it.id to clientsAccountsCopy(session, "accounts.add.mailboxOption", "label" to it.clientMarketingLabel(),
                "address" to it.text("address"))
        }) { mailbox = it }
        PageNote(label("accounts.enrollConsequence"))
        PageButton(label("accounts.enroll"), mailbox.isNotEmpty() && actions.busy == null) {
            actions.submit("enroll", label("accounts.error")) {
                val result = session.post(clientsAccountsApi, clientMarketingBody("mailboxConnectionId" to mailbox))
                require(result.id.isNotEmpty())
                session.open("$clientsAccountsHome/${segment(result.id)}")
            }
        }
    }
    PageButton(label("accounts.add.mailboxConnect"), actions.busy == null) { fresh = !fresh }
    if (!fresh) return
    ClientMarketingChoice(label("audience.question"), audience, listOf("personal", "team").map {
        it to label("audience.$it")
    }) { audience = it }
    AccountsAudienceHints(session)
    // Whether this installation can sign in to Google, read with the screen.
    val google = readPage("mailbox-providers", actions.version) { session.get("$clientMarketingApi/providers") }
        .value?.rows("providers")?.any { it.text("provider") == "google" && it.optBoolean("available") } == true
    if (picker) {
        // The hint is advisory; the person chooses the permissions before Google asks.
        AccountCapabilityPicker(session, "google", loginHint = pickerHint, actions = actions, onFinished = {
            picker = false
            returned++
        }, onClose = { picker = false })
    }
    if (team && google && origins?.teamGoogleReview == null) {
        PageNote(label("mailSetup.setup.publicOriginNotConfigured"))
    }
    // The form starts over when the audience changes, as the web's does.
    key(audience) {
        MailboxConnectForm(
            session,
            connected = { record ->
                session.open(clientMarketingQuery("/settings/accounts/${segment("mailbox:" + record.id)}",
                    "reviewChannel" to review))
            },
            signIn = MailboxSignIn(
                label("mailSetup.connect.gmailTitle"),
                offered = { _, discovery ->
                    // Before the lookup any address may be Google's; after it, only one the lookup chose.
                    val ready = google && (!team || origins?.teamGoogleReview != null)
                    if (discovery == null) ready else ready && discovery.text("provider") == "google" &&
                        discovery.obj("authentication").text("strategy") == "oauth2" &&
                        discovery.obj("authentication").optBoolean("available")
                },
                start = { email ->
                    pickerHint = email
                    if (!team) {
                        picker = true
                    } else actions.submit("google", label("accounts.error")) {
                        // A personal Google sign-in chooses its permissions in the capability picker, like every
                        // other personal connect; team review keeps the shared mailbox's returnTo flow.
                        val payload = clientMarketingBody("capabilities" to JSONArray(
                            listOf("gmail.read", "gmail.compose", "gmail.send", "gmail.modify"),
                        ))
                        if (email.contains("@")) payload.put("loginHint", email)
                        val teamOrigins = requireNotNull(origins)
                        val target = requireNotNull(teamOrigins.teamGoogleReview)
                        val uri = Uri.parse(target)
                        val admin = Uri.parse(teamOrigins.admin)
                        val sameSite = uri.scheme == "https" && uri.host == admin.host && uri.port == admin.port
                        require(sameSite && uri.userInfo == null && uri.fragment == null &&
                            uri.path.orEmpty().endsWith("/settings/google") &&
                            uri.getQueryParameters("reviewChannel") == listOf("team"))
                        payload.put("returnTo", target)
                        val result = session.post("$clientMarketingApi/connections/google/start", payload)
                        val url = Uri.parse(result.text("authorizeUrl"))
                        require(url.scheme == "https" && url.host == "accounts.google.com" && url.userInfo == null)
                        urls.openUri(url.toString())
                    }
                },
            ),
            openExisting = { existing, discovery ->
                // The account a lookup found already connected, on the page the web opens for it.
                val base = when {
                    existing.text("kind") != "mailbox_connection" ->
                        if (discovery.text("provider") == "google") "/settings/google/comms:"
                        else "/settings/accounts/comms:"
                    existing.text("scope") == "team" -> "/admin/connections/mailbox:"
                    else -> "/settings/accounts/mailbox:"
                }
                val shared = base.startsWith("/admin/")
                val withReview = if (shared) "" else review
                session.open(clientMarketingQuery("$base${existing.id}", "reviewChannel" to withReview))
            },
            relaunch = returned,
        )
    }
}
