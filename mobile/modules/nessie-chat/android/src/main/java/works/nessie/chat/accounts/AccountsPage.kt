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
                for ((root, row) in installed) ClientMarketingLink(row.clientMarketingLabel(),
                    row.obj("installation").optJSONArray("origins")?.optString(0)) {
                    session.open("/comms/$root/${segment(row.id)}")
                }
            }
            NessieSection {
                for (row in endpoints.filter { it.optBoolean("canRead") }) {
                    ClientMarketingLink(row.clientMarketingLabel(), label("accounts.channelState." + accountsState(row))) {
                        session.open("$clientsAccountsHome/${segment(row.id)}")
                    }
                }
            }
        } else if (!read.failed) {
            if (!directory.isNull("personal")) ClientsAccountsPersonalSms(session, id, directory.obj("personal"), actions)
            else ClientsAccountDetail(session, directory.obj("endpoint"), actions)
        }
    }
}

private fun accountsState(row: JSONObject): String = when {
    row.text("status") == "disconnected" -> "disconnected"
    row.obj("connection").text("status") == "needs_reauthorization" -> "needs_reconnecting"
    row.text("status") == "read_only" -> if (row.text("provider") == "whatsapp" && !row.isNull("audience"))
        "finishing_setup" else "read_only"
    else -> "connected"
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
    NessiePageHeader(endpoint.clientMarketingLabel(), subtitle = endpoint.text("address"))
    PageNote(label("providers.$provider"))
    PageNote(label("accounts.channelState.$state"))
    if (provider == "web" && live && manage) ClientsAccountWidget(session, endpoint, actions)
    if (provider == "web" && !live) PageNote(label("web.page.removedBody"))
    if (meta && state in listOf("needs_reconnecting", "disconnected")) {
        ClientsAccountsMetaStart(session, actions, "accounts.meta.reconnect")
    }
    if (provider != "web" && (manage || endpoint.optBoolean("canSync"))) {
        val health = endpoint.text("syncHealthCode")
        val prefix = if (meta) "accounts.metaHealth." else "accounts.syncHealth."
        NessieSection(title = label(prefix + "title")) {
            val report = if (meta && !live) "disconnected" else health
            if (report.isNotEmpty()) PageNote(clientsAccountsCopy(session, prefix + "status." + report,
                "provider" to label("providers.$provider")))
            if (endpoint.optBoolean("canSync") && (!meta || live && health in listOf("healthy", "not_synced",
                    "temporarily_unavailable", "monitor_needs_reauthorization"))) {
                PageButton(label(if (meta) prefix + "import" else prefix + "syncNow"), actions.busy == null) {
                    action("sync", clientMarketingBody("history" to false))
                }
            }
            if (!meta && !endpoint.optBoolean("historyComplete")) PageNote(label("accounts.historyIncomplete"))
        }
    }
    if (meta && live && manage) {
        if (endpoint.obj("connection").text("status") == "active") {
            NessieSwitchRow(label("accounts.replies.switch"), endpoint.optBoolean("repliesEnabled"), {
                action("replies", clientMarketingBody("enabled" to it))
            })
        } else PageNote(label("accounts.replies.reconnectFirst"))
        PageNote(label("accounts.replies.window"))
    }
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
        PageButton(label("templates.channelLine.open")) { session.open("/comms/outreach?tab=templates") }
    }
    if (manage) ClientsAccountAccess(session, endpoint, actions)
    if (provider == "email" && live) PageButton(label("settings.pairedAgents.mailDoorway.title")) {
        session.open(MAIL_PROGRAMS_PATH)
    }
    if (endpoint.text("roomChannelId").isNotEmpty()) {
        PageButton(label("agents.openActivity")) { session.open("$clientsAccountsHome/$id/activity") }
    }
    if (endpoint.optBoolean("canManageAgents")) {
        ClientsAccountAgents(session, endpoint, actions)
        if (provider != "whatsapp" || endpoint.isNull("audience")) ClientsAccountServices(session, endpoint, actions)
    }
    if (live && endpoint.optBoolean("canDisconnect") && provider != "web") {
        PageButton(label("accounts.disconnect.action"), actions.busy == null) { disconnect = true }
        NessieConfirm(
            isPresented = disconnect,
            title = clientsAccountsCopy(session, "accounts.disconnect.title", "label" to endpoint.clientMarketingLabel()),
            message = clientsAccountsCopy(session, "accounts.disconnect.body", "label" to endpoint.clientMarketingLabel()),
            confirmTitle = label("accounts.disconnect.action"), cancelTitle = label("common.cancel"),
            onDismiss = { disconnect = false }, onConfirm = { action("disconnect", clientMarketingBody("confirm" to true)) },
        )
    }
}

@Composable
internal fun ClientsAccountSavedField(session: PageSession, key: String, value: String, actions: PageActions,
    multiline: Boolean = false, save: (String) -> Unit) {
    var text by remember(value) { mutableStateOf(value) }
    ClientMarketingField(clientsAccountsCopy(session, key), text, { text = it }, multiline)
    if (text != value) PageButton(clientsAccountsCopy(session, "common.save"), actions.busy == null) { save(text) }
}
