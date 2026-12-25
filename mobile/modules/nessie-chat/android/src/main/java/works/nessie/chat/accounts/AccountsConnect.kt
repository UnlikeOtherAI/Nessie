package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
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
        // The section appears only while the deployment offers Apple Messages for Business;
        // the reads that decide run inside the composable, before its conditional content.
        ClientsAccountsAppleBusiness(session, actions)
        AccountsAddWebsite(session, actions)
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

/** Apple Messages for Business: offered only while the deployment says so, and only a team
 *  owner or admin can connect it. One POST creates the channel. Mirrors AccountsAppleBusiness. */
@Composable
private fun ClientsAccountsAppleBusiness(session: PageSession, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val me = readPage("apple-admin", actions.version) { session.get("/api/auth/me") }
    val admin = me.value?.obj("context")?.text("teamId") == session.route.team &&
        me.value?.obj("user")?.cardStrings("roleIds")?.any { it in setOf("owner", "admin") } == true
    val status = readPage("apple-business-status", actions.version) {
        session.get("$clientMarketingApi/apple-business/status")
    }
    if (me.failed || status.failed) {
        NessieErrorState(session.copy.text("Connections", "integrations.connectFailed",
            "service" to session.copy.text("Connections", "providers.apple_business")), onRetry = actions::refresh)
        return
    }
    val label = status.value?.text("label").orEmpty()
    if (label.isEmpty()) return
    NessieSection(title = session.copy.text("Connections", "providers.apple_business")) {
        NessieText(label)
        if (admin) {
            PageButton(label("accounts.add.connect"), actions.busy == null) {
                actions.submit("apple", session.copy.text("Connections", "integrations.connectFailed",
                    "service" to session.copy.text("Connections", "providers.apple_business"))) {
                    val result = session.post("$clientMarketingApi/apple-business/connect", JSONObject())
                    runCatching { UUID.fromString(result.text("id")) }
                        .getOrElse { throw PageFailure("INVALID_APPLE_CHANNEL") }
                    session.openAccount(result.text("id"))
                }
            }
        } else {
            PageNote(label("accounts.add.metaAdminOnly"))
        }
    }
}

@Composable
private fun ClientsAccountsSmsConnect(session: PageSession, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val status = readPage("sms-status", actions.version) { session.get(
        "$clientMarketingApi/sms-administration/status") }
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
    AccountsAudienceHints(session)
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
internal fun ClientsAccountsMetaStart(
    session: PageSession, actions: PageActions, button: String, refusal: String = "accounts.add.metaAdminOnly",
) {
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
        !allowed -> PageNote(label(refusal))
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
            if (attempt.rows("teams").none { it.id == session.route.team }) {
                PageNote(label(if (session.route.team.isEmpty()) "connect.noTeam"
                    else "connect.errors.teamForbidden"))
            } else {
                // The web starts every available account ticked and replies on; only what the
                // person changes differs. Refused accounts stay unticked for this attempt.
                var selected by remember(path) { mutableStateOf(emptyMap<Pair<String, String>, Boolean>()) }
                var refused by remember(path) { mutableStateOf(emptySet<Pair<String, String>>()) }
                var metaBusy by remember(path) { mutableStateOf(false) }
                var metaError by remember(path) { mutableStateOf<String?>(null) }
                val scope = rememberCoroutineScope()
                var replies by remember(path) { mutableStateOf(true) }
                val pages = attempt.rows("pages")
                fun ticked(pageId: String, provider: String, available: Boolean): Boolean =
                    available && (pageId to provider) !in refused && (selected[pageId to provider] ?: true)
                for (page in pages) {
                    val pageId = page.text("pageId")
                    NessieSection(title = page.text("pageName")) {
                        for (provider in listOf("facebook", "instagram")) {
                            if (page.isNull(provider)) {
                                PageNote(label("connect.noInstagram"))
                                continue
                            }
                            val option = page.obj(provider)
                            val title = clientsAccountsCopy(session,
                                "connect." + (if (provider == "facebook") "facebook" else "instagram") + "Messages",
                                "username" to option.text("username"))
                            val key = pageId to provider
                            val note = when {
                                key in refused -> label("connect.unavailable.connected_elsewhere")
                                !option.optBoolean("available") ->
                                    label("connect.unavailable." + option.text("reason"))
                                option.text("endpointId").isNotEmpty() -> label("connect.alreadyHere")
                                else -> ""
                            }
                            NessieSwitchRow(title, ticked(pageId, provider, option.optBoolean("available")), {
                                selected = selected + (key to it)
                            }, lockedReason = if (option.optBoolean("available") && key !in refused) null else note)
                            if (note.isNotEmpty() && option.optBoolean("available")) PageNote(note)
                        }
                    }
                }
                if (pages.any { !it.isNull("instagram") }) PageNote(label("connect.instagramAccess"))
                NessieSwitchRow(label("accounts.replies.switch"), replies, { replies = it })
                PageNote(label("connect.repliesHelp"))
                val choices = pages.mapNotNull { page ->
                    val pageId = page.text("pageId")
                    val facebook = ticked(pageId, "facebook", !page.isNull("facebook") &&
                        page.obj("facebook").optBoolean("available"))
                    val instagram = ticked(pageId, "instagram", !page.isNull("instagram") &&
                        page.obj("instagram").optBoolean("available"))
                    if (facebook || instagram) clientMarketingBody("pageId" to pageId,
                        "facebook" to facebook, "instagram" to instagram) else null
                }
                val count = choices.sumOf { choice ->
                    listOf("facebook", "instagram").count { choice.optBoolean(it) }
                }
                val submit = if (metaBusy) label("connect.connecting")
                    else accountsCount(session, "connect.submit", count)
                PageButton(submit, choices.isNotEmpty() && actions.busy == null && !metaBusy) {
                    val refusal = mapOf(
                        "ACCOUNT_CONNECTED_ELSEWHERE" to "connect.errors.connectedElsewhere",
                        "ACCOUNT_UNAVAILABLE" to "connect.errors.accountUnavailable",
                        "PAGE_NOT_DISCOVERED" to "connect.errors.pageNotDiscovered",
                        "NOTHING_SELECTED" to "connect.errors.nothingSelected",
                        "TEAM_FORBIDDEN" to "connect.errors.teamForbidden",
                        "SESSION_NOT_READY" to "connect.errors.sessionNotReady",
                        "FORBIDDEN" to "connect.errors.forbidden",
                        "VALIDATION_ERROR" to "connect.errors.validation",
                    )
                    metaBusy = true
                    scope.launch {
                        try {
                            val result = session.post("$path/complete", clientMarketingBody(
                                "teamId" to session.route.team, "repliesEnabled" to replies,
                                "selections" to JSONArray(choices)))
                            val endpoint = result.rows("endpoints").firstOrNull()?.id
                            if (endpoint == null) session.open(clientsAccountsHome) else session.openAccount(endpoint)
                        } catch (failure: PageFailure) {
                            if (!session.active()) return@launch
                            val accounts = failure.detail?.optJSONObject("details")?.optJSONArray("accounts")
                            if (failure.code == "ACCOUNT_CONNECTED_ELSEWHERE" && accounts != null) {
                                // The accounts another workspace holds stay unticked for this attempt.
                                val keys = (0 until accounts.length()).mapNotNull { index ->
                                    val account = accounts.optJSONObject(index) ?: return@mapNotNull null
                                    val provider = account.text("provider")
                                    if (account.text("pageId").isNotEmpty() &&
                                        provider in setOf("facebook", "instagram")) account.text("pageId") to provider
                                    else null
                                }
                                refused = refused + keys
                            }
                            metaError = label(refusal[failure.code] ?: "connect.errors.failed")
                        } catch (_: Exception) {
                            if (session.active()) metaError = label("connect.errors.failed")
                        } finally {
                            metaBusy = false
                        }
                    }
                }
                metaError?.let { PageNote(it) }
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

/** The one step before designing a website chat: a name and, when known, the website. */
@Composable
private fun AccountsAddWebsite(session: PageSession, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    var name by remember { mutableStateOf("") }
    var domain by remember { mutableStateOf("") }
    var invalid by remember { mutableStateOf(false) }
    NessieSection(title = label("accounts.add.web")) {
        AccountsField(label("web.add.nameLabel"), name, { name = it.take(80) }, help = label("web.add.nameHelp"),
            placeholder = label("web.add.namePlaceholder"))
        AccountsField(label("web.add.domainLabel"), domain, { domain = it; invalid = false },
            help = label("web.add.domainHelp"), placeholder = label("web.add.domainPlaceholder"),
            error = if (invalid) label("web.add.domainInvalid") else null)
        PageButton(label("web.add.create"), actions.busy == null) {
            val normalised = accountsWidgetDomain(domain)
            invalid = domain.isNotBlank() && normalised == null
            if (!invalid) actions.submit("web", label("web.add.createError")) {
                val payload = clientMarketingBody("label" to name.trim().ifEmpty { label("web.add.namePlaceholder") })
                if (normalised != null) payload.put("domain", normalised)
                session.openAccount(session.post("$clientMarketingApi/website-chat", payload).text("endpointId"))
            }
        }
    }
}

/** Who can read and reply under each choice, both on screen beside the choice. */
@Composable
internal fun AccountsAudienceHints(session: PageSession) {
    val team = session.route.teams.firstOrNull { it.id == session.route.team }?.clientMarketingLabel().orEmpty()
    for (choice in listOf("personal", "team")) {
        PageNote(clientsAccountsCopy(session, "audience.$choice") + " · " +
            clientsAccountsCopy(session, "audience.${choice}Hint", "team" to team))
    }
}
