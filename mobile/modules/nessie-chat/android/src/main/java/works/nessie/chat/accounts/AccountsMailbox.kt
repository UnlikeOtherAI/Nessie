package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ClientsAccountsMailbox(session: PageSession, mailboxes: List<JSONObject>, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val urls = LocalUriHandler.current
    val origins = LocalClientMarketingOrigins.current
    var audience by remember { mutableStateOf("personal") }
    var mailbox by remember { mutableStateOf("") }
    var fresh by remember { mutableStateOf(false) }
    var address by remember { mutableStateOf("") }
    var discovery by remember { mutableStateOf<JSONObject?>(null) }
    var password by remember { mutableStateOf("") }
    var username by remember { mutableStateOf("") }
    var incoming by remember { mutableStateOf("") }
    var outgoing by remember { mutableStateOf("") }
    var advanced by remember { mutableStateOf(false) }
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
    PageButton(label("accounts.add.mailboxConnect"), actions.busy == null) {
        fresh = !fresh
        password = ""
        discovery = null
    }
    if (!fresh) return
    ClientMarketingField(label("mailSetup.setup.emailPrompt"), address, {
        if (actions.busy == null) { address = it; discovery = null; password = "" }
    })
    ClientMarketingChoice(label("audience.question"), audience, listOf("personal", "team").map {
        it to label("audience.$it")
    }) { audience = it }
    val email = address.trim()
    val providers = readPage("mailbox-providers", actions.version) { session.get("$clientMarketingApi/providers") }
    if (providers.value?.rows("providers")?.any { it.text("provider") == "google" && it.optBoolean("available") } == true) {
        if (audience == "team" && origins?.teamGoogleReview == null) {
            PageNote(label("mailSetup.setup.publicOriginNotConfigured"))
        }
        PageButton(label("mailSetup.connect.gmailTitle"), actions.busy == null &&
            (audience != "team" || origins?.teamGoogleReview != null)) {
            actions.submit("google", label("accounts.error")) {
                val payload = clientMarketingBody("capabilities" to JSONArray(
                    listOf("gmail.read", "gmail.compose", "gmail.send", "gmail.modify"),
                ))
                if (email.contains("@")) payload.put("loginHint", email)
                if (audience == "team") {
                    val teamOrigins = requireNotNull(origins)
                    val review = requireNotNull(teamOrigins.teamGoogleReview)
                    val uri = Uri.parse(review)
                    val admin = Uri.parse(teamOrigins.admin)
                    require(uri.scheme == "https" && uri.host == admin.host && uri.port == admin.port &&
                        uri.userInfo == null && uri.fragment == null && uri.path.orEmpty().endsWith("/settings/google") &&
                        uri.getQueryParameters("reviewChannel") == listOf("team"))
                    payload.put("returnTo", review)
                }
                val result = session.post("$clientMarketingApi/connections/google/start", payload)
                val url = Uri.parse(result.text("authorizeUrl"))
                require(url.scheme == "https" && url.host == "accounts.google.com" && url.userInfo == null)
                urls.openUri(url.toString())
            }
        }
    }
    val found = discovery
    if (found == null) {
        PageButton(label("mailSetup.setup.continue"), email.contains("@") && actions.busy == null) {
            actions.submit("discover", label("accounts.error")) {
                val result = session.post("$clientMarketingApi/mailbox-connections/discover",
                    clientMarketingBody("email" to email, "scope" to "user"))
                val trusted = result.obj("trustedImapSmtp")
                incoming = trusted.obj("imap").text("host")
                outgoing = trusted.obj("smtp").text("host")
                username = if (trusted.text("username") == "local_part") email.substringBefore('@') else email
                advanced = trusted.length() == 0 && result.obj("ui").optBoolean("requiresAdvancedSettings")
                discovery = result
            }
        }
    } else {
        NessiePageMargin {
            NessieFormField(label("mailSetup.setup.password")) {
                NessieTextField(password, { password = it }, label("mailSetup.setup.password"),
                    isSecure = true, enabled = actions.busy == null)
            }
        }
        NessieSwitchRow(label("mailSetup.setup.advancedSettings"), advanced, { advanced = it })
        if (advanced) {
            ClientMarketingField(label("mailSetup.setup.incoming"), incoming, { incoming = it })
            ClientMarketingField(label("mailSetup.setup.outgoing"), outgoing, { outgoing = it })
            ClientMarketingField(label("mailSetup.setup.username"), username, { username = it })
        }
        PageButton(label("mailSetup.setup.connect"), password.isNotEmpty() && actions.busy == null) {
            val payload = clientMarketingBody("scope" to "user", "teamId" to null, "address" to email, "label" to email,
                "password" to password, "username" to username)
            val trusted = found.obj("trustedImapSmtp")
            for ((leg, host) in listOf("imap" to incoming.trim(), "smtp" to outgoing.trim())) {
                if (host.isEmpty()) continue
                payload.put(leg + "Host", host)
                val settings = trusted.obj(leg)
                if (host == settings.text("host")) {
                    payload.put(leg + "Port", settings.optInt("port"))
                    payload.put(leg + "Security", settings.text("security"))
                }
            }
            actions.submit("connect", label("accounts.error")) {
                val result = session.post("$clientMarketingApi/mailbox-connections", payload)
                password = ""
                require(result.id.isNotEmpty())
                session.open(clientMarketingQuery("/settings/accounts/${segment("mailbox:" + result.id)}",
                    "reviewChannel" to if (audience == "team") "team" else ""))
            }
        }
    }
}
