package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Date

internal const val clientsAccountsHome = "/comms/accounts"
internal const val clientsAccountsApi = "$clientMarketingApi/endpoints"

internal fun clientsAccountsCopy(session: PageSession, key: String, vararg args: Pair<String, Any?>) =
    session.copy.text("ClientsAccounts", key, *args)

@Composable
internal fun AccountsPage(session: PageSession) {
    if (!session.clientMarketingScope()) return
    val parts = session.uri.pathSegments
    val id = segment(parts.getOrNull(2).orEmpty())
    val actions = rememberActions()
    when {
        parts.getOrNull(1) == "clients-channel" -> ClientsAccountsAdd(session, actions)
        id == "connect" -> ClientsAccountsConnect(session, actions)
        id.isNotEmpty() && parts.getOrNull(3) == "activity" -> ClientsAccountsActivity(session, id, actions)
        else -> ClientsAccountsDirectory(session, id, actions)
    }
}

internal suspend fun <T> clientsAccountOptional(read: suspend () -> T): T? = try {
    read()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    null
}

@Composable
private fun ClientsAccountsDirectory(session: PageSession, id: String, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val read = readPage(session.route.address, actions.version) {
        coroutineScope {
            val directoryJob = async { session.get(clientsAccountsApi) }
            if (id.isEmpty()) {
                val newsletterJob = async {
                    clientsAccountOptional { session.get("$clientMarketingApi/newsletter/forms").rows("forms") }.orEmpty()
                }
                val contactFormsJob = async {
                    clientsAccountOptional { session.get("$clientMarketingApi/contact-forms").rows("forms") }.orEmpty()
                }
                directoryJob.await() to listOf(
                    "newsletter/forms" to newsletterJob.await(),
                    "contact-forms" to contactFormsJob.await(),
                )
            } else {
                val personalJob = async {
                    clientsAccountOptional {
                        session.page("$clientMarketingApi/sms/numbers?audience=personal").rows("data")
                            .firstOrNull { segment(it.text("endpointId")) == id }
                    }
                }
                val directory = directoryJob.await()
                val personal = personalJob.await()
                val endpoint = directory.rows("endpoints").firstOrNull { segment(it.id) == id && it.optBoolean("canRead") }
                require(personal != null || endpoint != null)
                clientMarketingBody("endpoint" to endpoint, "personal" to personal) to emptyList()
            }
        }
    }
    val title = read.value?.first?.obj("endpoint")?.clientMarketingLabel()?.ifEmpty { null } ?: label("accounts.title")
    ClientMarketingScreen(session, title, label("accounts.error"), actions, read) {
        val (directory, forms) = read.value ?: return@ClientMarketingScreen
        if (id.isEmpty()) {
            PageButton(label("accounts.add.action")) { session.open("/compose/clients-channel") }
            val installed = forms.flatMap { (root, records) -> records.filter {
                it.optBoolean("channel") && !it.isNull("installation")
            }.map { root to it } }.sortedByDescending { it.second.obj("installation").text("lastSeenAt") }
            val endpoints = directory.rows("endpoints")
            if (endpoints.isEmpty() && installed.isEmpty()) {
                NessieEmptyState(label("accounts.empty"), message = label("accounts.emptyHelp"))
            }
            if (installed.isNotEmpty()) NessieSection(title = label("accounts.websites.title")) {
                for ((root, row) in installed) {
                    val installation = row.obj("installation")
                    val seen = if (root == "contact-forms") "seenContact" else "seen"
                    ClientMarketingLink(row.clientMarketingLabel(), listOfNotNull(
                        installation.optJSONArray("origins")?.optString(0),
                        clientsAccountsCopy(session, "accounts.websites.$seen",
                            "when" to accountsAgo(session, installation.text("lastSeenAt"))),
                    ).joinToString("\n")) { session.open("/comms/$root/${segment(row.id)}") }
                }
            }
            NessieSection {
                for (row in endpoints.filter { it.optBoolean("canRead") }) {
                    AccountsListRow(session, row) { session.open("$clientsAccountsHome/${segment(row.id)}") }
                }
            }
        } else if (!read.failed) {
            if (!directory.isNull("personal")) ClientsAccountsPersonalSms(session, id, directory.obj("personal"),
                actions)
            else ClientsAccountDetail(session, directory.obj("endpoint"), actions)
        }
    }
}

@Composable
private fun ClientsAccountDetail(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val id = segment(endpoint.id)
    val path = "$clientsAccountsApi/$id"
    val provider = endpoint.text("provider")
    val state = accountsState(endpoint)
    val manage = endpoint.optBoolean("canManage")
    val live = endpoint.text("status") != "disconnected"
    val meta = provider in listOf("facebook", "instagram")
    var disconnect by remember(id) { mutableStateOf(false) }
    fun action(suffix: String, payload: JSONObject) {
        actions.submit(suffix, label("accounts.error")) {
            session.post("$path/$suffix", payload)
            actions.refresh()
        }
    }
    val dedicated = provider == "whatsapp" && !endpoint.isNull("audience")
    // The address does not say what kind of channel this is, and only a website chat has help.
    NamedPageHelp(if (provider == "web" && live) "websiteChat" else null)
    NessiePageHeader(endpoint.clientMarketingLabel(), subtitle = endpoint.text("address"))
    // A website chat says its state in its own status line.
    if (provider != "web") {
        PageNote(label("providers.$provider"))
        if (dedicated) PageNote(clientsAccountsCopy(session,
            if (endpoint.text("audience") == "personal") "audience.onlyYou" else "audience.sharedWithTeam",
            "team" to accountsTeamName(session)))
        PageNote(label(if (dedicated || meta) "accounts.channelState.$state"
            else "accounts.status.${endpoint.text("status")}"))
    }
    val website = provider == "web" && live
    if (website) ClientsAccountWidget(session, endpoint, actions, team = {
        if (manage) ClientsAccountAccess(session, endpoint, actions)
        if (endpoint.optBoolean("canManageAgents")) ClientsAccountAgents(session, endpoint, actions)
    }, services = {
        if (endpoint.optBoolean("canManageAgents")) ClientsAccountServices(session, endpoint, actions)
    })
    if (provider == "web" && !live) {
        PageNote(label("web.page.status.removed"))
        PageNote(label("web.page.removedBody"))
        PageButton(label("web.page.openInbox")) { session.open("/comms") }
    }
    if (dedicated) {
        if (state == "finishing_setup") AccountsWarning(label("accounts.whatsapp.finishing"))
        if (state == "needs_reconnecting") AccountsWarning(label("accounts.whatsapp.needsReconnecting") +
            if (manage) "" else " " + label("accounts.meta.askAdministrator"))
        if (state == "disconnected") PageNote(clientsAccountsCopy(session, "accounts.metaHealth.help.disconnected",
            "provider" to label("providers.whatsapp")))
    }
    if (meta && state == "needs_reconnecting") {
        AccountsWarning(label("accounts.meta.needsReconnecting"))
        ClientsAccountsMetaStart(session, actions, "accounts.meta.reconnect", "accounts.meta.askAdministrator")
    }
    if (provider != "web" && !dedicated) {
        AccountsChannelEdit(session, endpoint, actions)
        if (provider == "email" && live && endpoint.obj("connection").text("status") == "needs_reauthorization") {
            AccountsSharedMailNotice(session, endpoint, actions)
        }
        AccountsIncoming(session, endpoint, actions)
        if (!meta && !endpoint.optBoolean("historyComplete")) PageNote(label("accounts.historyIncomplete"))
        if (provider == "whatsapp") AccountsTemplatesLine(session, actions)
    }
    if (meta && live && manage) AccountsReplies(session, endpoint, actions)
    if (!meta && provider !in listOf("web", "whatsapp") && manage && state == "read_only") {
        var stopped by remember(id) { mutableStateOf(Date()) }
        var handover by remember(id) { mutableStateOf("") }
        NessieSection(title = label("accounts.activateTitle")) {
            PageNote(label("accounts.activateHelp"))
            NessiePageMargin {
                LocalDateTimeRow(session.copy, label("accounts.priorSenderStopped"), stopped, { stopped = it },
                    mode = NessieDateMode.DateTime, max = Date())
            }
            ClientMarketingField(label("accounts.handoverReference"), handover, { handover = it })
            PageButton(label("accounts.activate"), handover.trim().length >= 8 && actions.busy == null) {
                action("activate", clientMarketingBody("priorSenderStoppedAt" to wireTime(stopped),
                    "handoverReference" to handover.trim()))
            }
        }
    }
    if (provider == "whatsapp") {
        if (manage && !endpoint.isNull("audience") && (live || endpoint.optBoolean("canDisconnect")) &&
            state in listOf("needs_reconnecting", "finishing_setup", "disconnected")) {
            ClientsAccountsWhatsApp(session, actions, endpoint.text("audience"))
        }
        if (manage && endpoint.text("audience") == "personal" && endpoint.text("status") == "active") {
            ClientsAccountSharePhone(session, endpoint, provider, actions)
        }
    }
    if (manage && !website) ClientsAccountAccess(session, endpoint, actions)
    if (provider == "email" && live) PageButton(label("settings.pairedAgents.mailDoorway.title")) {
        session.open(MAIL_PROGRAMS_PATH)
    }
    if (endpoint.text("roomChannelId").isNotEmpty()) {
        PageButton(label("agents.openActivity")) { session.open("$clientsAccountsHome/$id/activity") }
    }
    if (endpoint.optBoolean("canManageAgents") && !website) {
        ClientsAccountAgents(session, endpoint, actions)
        if (provider != "whatsapp" || endpoint.isNull("audience")) ClientsAccountServices(session, endpoint, actions)
    }
    if (live && endpoint.optBoolean("canDisconnect") && provider != "web") {
        PageButton(label("accounts.disconnect.action"), actions.busy == null) { disconnect = true }
        NessieConfirm(
            isPresented = disconnect,
            title = clientsAccountsCopy(session, "accounts.disconnect.title",
                "label" to endpoint.clientMarketingLabel()),
            message = clientsAccountsCopy(session, "accounts.disconnect.body",
                "label" to endpoint.clientMarketingLabel()),
            confirmTitle = label("accounts.disconnect.action"), cancelTitle = label("common.cancel"),
            onDismiss = { disconnect = false }, onConfirm = { action("disconnect",
                clientMarketingBody("confirm" to true)) },
        )
    }
}

/** Whether Nessie answers customers on a Facebook or Instagram channel. */
@Composable
private fun AccountsReplies(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val status = readPage("meta-status", actions.version) {
        clientsAccountOptional { session.get("/api/v1/comms/meta/status") } ?: JSONObject()
    }
    val active = endpoint.obj("connection").text("status") == "active"
    fun change(enabled: Boolean) {
        actions.submitRecovering("replies", { error ->
            label("accounts.replies." + when (error.serverCode) {
                "ENDPOINT_DISCONNECTED" -> "disconnected"
                "CONNECTION_NOT_ACTIVE", "REPLY_UNAVAILABLE" -> "unavailable"
                else -> if (enabled) "enableError" else "disableError"
            })
        }) {
            session.post("$clientsAccountsApi/${segment(endpoint.id)}/replies",
                clientMarketingBody("enabled" to enabled))
            actions.refresh()
        }
    }
    NessieSection(title = label("accounts.replies.title")) {
        ClientsSwitchRow(label("accounts.replies.switch"), endpoint.optBoolean("repliesEnabled"), ::change,
            actions.error, accepting = actions.busy == null,
            lockedReason = if (active) null else label("accounts.replies.reconnectFirst"))
        val human = status.value?.optBoolean("humanAgentWindow") == true
        PageNote(label("accounts.replies.window") + if (human) " " + label("accounts.replies.humanWindow") else "")
    }
}
