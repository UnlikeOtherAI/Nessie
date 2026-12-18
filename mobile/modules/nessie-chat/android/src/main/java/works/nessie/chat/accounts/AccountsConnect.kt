package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ClientsAccountsAdd(session: PageSession, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val read = readPage("accounts-add", actions.version) { session.get(clientsAccountsApi) }
    ClientMarketingScreen(session, label("accounts.add.title"), label("accounts.error"), actions, read) {
        val data = read.value ?: return@ClientMarketingScreen
        NessieSection(title = label("accounts.add.meta")) {
            ClientsAccountsMetaStart(session, actions, "accounts.add.connect")
        }
        NessieSection(title = label("accounts.add.web")) {
            var name by remember { mutableStateOf("") }
            var domain by remember { mutableStateOf("") }
            ClientMarketingField(label("web.add.nameLabel"), name, { name = it.take(80) })
            ClientMarketingField(label("web.add.domainLabel"), domain, { domain = it })
            PageButton(label("accounts.add.webAction"), name.isNotBlank() && actions.busy == null) {
                actions.submit("web", label("accounts.error")) {
                    val payload = clientMarketingBody("label" to name.trim())
                    if (domain.isNotBlank()) payload.put("domain", domain.trim())
                    session.openAccount(session.post("$clientMarketingApi/website-chat", payload).text("endpointId"))
                }
            }
        }
        NessieSection(title = label("accounts.add.mailbox")) {
            ClientsAccountsMailbox(session, data.rows("availableMailboxes"), actions)
        }
        NessieSection(title = label("accounts.add.whatsapp")) {
            ClientsAccountsWhatsApp(session, actions)
        }
        NessieSection(title = label("accounts.add.sms")) {
            ClientsAccountsSmsConnect(session, actions)
        }
    }
}

private fun PageSession.openAccount(id: String) {
    require(segment(id).isNotEmpty())
    open("$clientsAccountsHome/${segment(id)}")
}

@Composable
private fun ClientsAccountsSmsConnect(session: PageSession, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val status = readPage("sms-status", actions.version) { session.get("$clientMarketingApi/sms-administration/status") }
    if (status.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
    val value = status.value ?: return
    if (!value.optBoolean("configured")) {
        PageNote(label("sms.channel.notConfigured"))
        return
    }
    var audience by remember { mutableStateOf("personal") }
    ClientMarketingChoice(label("audience.question"), audience, listOf("personal", "team").map {
        it to label("audience.$it")
    }) { audience = it }
    val numbers = readPage("sms-numbers" to audience, actions.version) {
        session.page(clientMarketingQuery("$clientMarketingApi/sms/numbers", "audience" to audience)).rows("data")
    }
    if (numbers.failed) NessieErrorState(label("accounts.error"), onRetry = actions::refresh)
    if (numbers.value?.isEmpty() == true) PageNote(label("sms.channel.adminOnly"))
    for (row in numbers.value.orEmpty()) PageButton(row.text("address"), actions.busy == null) {
        actions.submit("sms", label("accounts.error")) {
            session.openAccount(session.post("$clientMarketingApi/sms/connect", clientMarketingBody(
                "audience" to audience, "id" to row.id, "revision" to row.getInt("revision"),
            )).text("endpointId"))
        }
    }
}

@Composable
internal fun ClientsAccountsMetaStart(session: PageSession, actions: PageActions, button: String) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val urls = LocalUriHandler.current
    val read = readPage("meta-start", actions.version) {
        val me = session.get("/api/auth/me")
        val roles = me.obj("user").optJSONArray("roleIds")
        val allowed = me.obj("context").text("teamId") == session.route.team &&
            roles != null && (0 until roles.length()).any { roles.optString(it) in listOf("owner", "admin") }
        allowed to (allowed && session.get("$clientMarketingApi/meta/status").optBoolean("configured"))
    }
    if (read.failed) NessieErrorState(label("accounts.add.metaFailed"), onRetry = actions::refresh)
    val (allowed, configured) = read.value ?: return
    when {
        !allowed -> PageNote(label("accounts.add.metaAdminOnly"))
        !configured -> PageNote(label("accounts.add.metaNotConfigured"))
        else -> PageButton(label(button), actions.busy == null) {
            actions.submit("meta", label("accounts.add.metaFailed")) {
                val result = session.post("$clientMarketingApi/meta/connect", JSONObject())
                val link = Uri.parse(result.text("authorizeUrl"))
                val host = link.host.orEmpty().lowercase()
                require(link.scheme == "https" && link.userInfo == null &&
                    (host == "facebook.com" || host.endsWith(".facebook.com")))
                val id = result.text("sessionId")
                java.util.UUID.fromString(id)
                urls.openUri(link.toString())
                session.open(clientMarketingQuery("$clientsAccountsHome/connect", "session" to id))
            }
        }
    }
}

@Composable
internal fun ClientsAccountsConnect(session: PageSession, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val id = session.uri.getQueryParameter("session").orEmpty()
    val valid = runCatching { java.util.UUID.fromString(id) }.isSuccess
    val path = "$clientMarketingApi/meta/connect/${segment(id)}"
    val read = readPage(path, actions.version) { if (valid) session.get(path) else JSONObject() }
    val status = read.value?.text("status").orEmpty()
    LaunchedEffect(path, status, actions.version) {
        if (status == "pending") { delay(3_000); actions.refresh() }
        if (status == "completed") {
            val endpoint = read.value?.rows("pages").orEmpty().firstNotNullOfOrNull { page ->
                listOf("facebook", "instagram").firstNotNullOfOrNull {
                    page.obj(it).text("endpointId").ifEmpty { null }
                }
            }
            if (endpoint == null) session.open(clientsAccountsHome) else session.openAccount(endpoint)
        }
    }
    ClientMarketingScreen(session, label("connect.title"), label("accounts.add.metaFailed"), actions, read) {
        val attempt = read.value ?: return@ClientMarketingScreen
        if (status == "authorized") {
            if (attempt.rows("teams").none { it.id == session.route.team }) PageNote(label("connect.errors.teamForbidden"))
            else {
                var selected by remember(path) { mutableStateOf(emptyMap<Pair<String, String>, Boolean>()) }
                var replies by remember(path) { mutableStateOf(false) }
                val pages = attempt.rows("pages")
                for (page in pages) {
                    val pageId = page.text("pageId")
                    NessieSection(title = page.text("pageName")) {
                        for (provider in listOf("facebook", "instagram")) {
                            if (page.isNull(provider)) continue
                            val option = page.obj(provider)
                            val title = clientsAccountsCopy(session,
                                if (provider == "facebook") "connect.facebookMessages" else "connect.instagramMessages",
                                "username" to option.text("username"))
                            val key = pageId to provider
                            if (option.optBoolean("available")) NessieSwitchRow(title, selected[key] == true, {
                                selected = selected + (key to it)
                            }) else NessieValueRow(title,
                                label("connect.unavailable." + option.text("reason")))
                        }
                    }
                }
                NessieSwitchRow(label("accounts.replies.switch"), replies, { replies = it })
                PageNote(label("connect.repliesHelp"))
                val choices = pages.mapNotNull { page ->
                    val pageId = page.text("pageId")
                    val facebook = selected[pageId to "facebook"] == true
                    val instagram = selected[pageId to "instagram"] == true
                    if (facebook || instagram) clientMarketingBody("pageId" to pageId,
                        "facebook" to facebook, "instagram" to instagram) else null
                }
                PageButton(label("accounts.add.connect"), choices.isNotEmpty() && actions.busy == null) {
                    actions.submit("complete", label("accounts.add.metaFailed")) {
                        val result = session.post("$path/complete", clientMarketingBody(
                            "teamId" to session.route.team, "repliesEnabled" to replies, "selections" to JSONArray(choices),
                        ))
                        val endpoint = result.rows("endpoints").firstOrNull()?.id
                        if (endpoint == null) session.open(clientsAccountsHome) else session.openAccount(endpoint)
                    }
                }
            }
        } else if (status == "pending") PageNote(label("connect.pending"))
        else if (status != "completed") {
            val code = attempt.text("failureCode")
            val outcome = when {
                !valid || status == "expired" -> "expired"
                code in listOf("denied", "no_pages") -> code
                else -> "provider_error"
            }
            PageNote(label("connect.outcome.$outcome"))
            ClientsAccountsMetaStart(session, actions, "connect.tryAgain")
        }
    }
}
