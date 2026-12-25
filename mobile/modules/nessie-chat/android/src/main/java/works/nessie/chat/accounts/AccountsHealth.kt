package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private fun accountsIsMeta(provider: String) = provider == "facebook" || provider == "instagram"

/** The one state a channel with a source connection shows beside its name, in the order a person acts on it. */
internal fun accountsState(row: JSONObject): String = when {
    row.text("status") == "disconnected" -> "disconnected"
    row.obj("connection").text("status") == "needs_reauthorization" -> "needs_reconnecting"
    row.text("status") == "read_only" -> if (row.text("provider") == "whatsapp" && !row.isNull("audience"))
        "finishing_setup" else "read_only"
    else -> "connected"
}

/** The address, or who reads it when the channel is named after itself. */
internal fun accountsSubtitle(session: PageSession, endpoint: JSONObject, team: String): String {
    val address = endpoint.text("address")
    if (address.isNotEmpty() && address != endpoint.text("label")) return address
    if (endpoint.text("audience") == "personal") return clientsAccountsCopy(session, "audience.onlyYou")
    if (endpoint.text("audience") == "team" && team.isNotEmpty()) {
        return clientsAccountsCopy(session, "audience.sharedWithTeam", "team" to team)
    }
    if (address.isNotEmpty()) return address
    return if (endpoint.text("provider") == "web") clientsAccountsCopy(session, "accounts.webNoSite") else ""
}

internal fun accountsTeamName(session: PageSession) =
    session.route.teams.firstOrNull { it.id == session.route.team }?.clientMarketingLabel().orEmpty()

/** A list row's state: a website chat is live once Nessie has seen its code load. */
private fun accountsStateText(session: PageSession, endpoint: JSONObject): String {
    val provider = endpoint.text("provider")
    if (provider == "web" && endpoint.text("status") != "disconnected") {
        return clientsAccountsCopy(session,
            if (endpoint.text("activatedAt").isNotEmpty()) "accounts.webLive" else "accounts.webWaiting")
    }
    if (!accountsIsMeta(provider) && endpoint.isNull("connection")) {
        return clientsAccountsCopy(session, "accounts.status.${endpoint.text("status")}")
    }
    return clientsAccountsCopy(session, "accounts.channelState.${accountsState(endpoint)}")
}

/** Whether messages are still arriving: the line a list row adds for the channel's managers. */
private fun accountsHealthText(session: PageSession, endpoint: JSONObject): String? {
    val provider = endpoint.text("provider")
    val code = endpoint.text("syncHealthCode")
    if (!endpoint.optBoolean("canManage") || code.isEmpty() || code == "healthy") return null
    val meta = accountsIsMeta(provider)
    if (!endpoint.isNull("connection") && !meta &&
        (provider == "whatsapp" || endpoint.obj("connection").text("status") != "active")) return null
    if (meta && (endpoint.text("status") == "disconnected" || code == "provider_needs_reauthorization")) return null
    val prefix = if (meta) "accounts.metaHealth.status." else "accounts.syncHealth.status."
    return clientsAccountsCopy(session, prefix + code, "provider" to clientsAccountsCopy(session,
        "providers.$provider"))
}

@Composable
internal fun AccountsListRow(session: PageSession, endpoint: JSONObject, open: () -> Unit) {
    val subtitle = accountsSubtitle(session, endpoint, accountsTeamName(session))
    ClientMarketingLink(endpoint.clientMarketingLabel(), listOfNotNull(
        subtitle.ifEmpty { null },
        clientsAccountsCopy(session, "providers.${endpoint.text("provider")}") + " · " +
            accountsStateText(session, endpoint),
        accountsHealthText(session, endpoint),
    ).joinToString("\n"), commsProviderMark(endpoint.text("provider")), open)
}

/** Incoming messages: the channel's health, when it last worked, and the one remedy it needs. */
@Composable
internal fun AccountsIncoming(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String, vararg args: Pair<String, Any?>) = clientsAccountsCopy(session, key, *args)
    if (!endpoint.optBoolean("canManage") && !endpoint.optBoolean("canSync")) return
    val provider = endpoint.text("provider")
    val meta = accountsIsMeta(provider)
    val live = endpoint.text("status") != "disconnected"
    val canSync = endpoint.optBoolean("canSync")
    @Composable
    fun sync(title: String) {
        if (actions.busy == "sync") PageNote(label("sync.running"))
        PageButton(title, actions.busy == null) {
            actions.submitRecovering("sync", { error ->
                val inactive = meta && error.serverCode == "CONNECTION_NOT_ACTIVE"
                label(if (inactive) "accounts.metaHealth.reconnectFirst" else "sync.error")
            }) {
                session.post("$clientsAccountsApi/${segment(endpoint.id)}/sync",
                    clientMarketingBody("history" to false))
                actions.refresh()
            }
        }
    }
    if (!meta) {
        val code = endpoint.text("syncHealthCode")
        NessieSection(title = label("accounts.syncHealth.title")) {
            if (code.isNotEmpty()) PageNote(label("accounts.syncHealth.status.$code"))
            if (code.isNotEmpty() && code != "healthy" &&
                endpoint.obj("connection").text("status") != "needs_reauthorization") {
                PageNote(label("accounts.syncHealth.help.$code"))
            }
            if (endpoint.text("lastSyncedAt").isNotEmpty()) PageNote(label("accounts.syncHealth.lastCompleted",
                "time" to accountsAgo(session, endpoint.text("lastSyncedAt"))))
            if (canSync) sync(label("accounts.syncHealth.syncNow"))
            if (endpoint.optBoolean("canManage") && endpoint.text("mailboxConnectionId").isNotEmpty()) {
                PageButton(label("accounts.syncHealth.openMailboxSettings")) {
                    session.open(accountsMailboxSettingsRoute(endpoint))
                }
            }
        }
        return
    }
    val code = if (live) endpoint.text("syncHealthCode") else "disconnected"
    val name = "provider" to label("providers.$provider")
    NessieSection(title = label("accounts.metaHealth.title")) {
        if (code.isNotEmpty()) PageNote(label("accounts.metaHealth.status.$code", name))
        if (code.isNotEmpty() && code != "healthy") PageNote(label("accounts.metaHealth.help.$code", name))
        val checked = endpoint.obj("connection").text("lastVerifiedAt")
        if (live && checked.isNotEmpty()) {
            PageNote(label("accounts.metaHealth.lastChecked", "time" to accountsAgo(session, checked)))
        }
        if (!live) ClientsAccountsMetaStart(session, actions, "accounts.meta.reconnect")
        else if (canSync && code == "healthy") sync(label("accounts.metaHealth.import"))
        else if (canSync && code in listOf("not_synced", "temporarily_unavailable", "monitor_needs_reauthorization")) {
            sync(label("accounts.metaHealth.retry"))
        }
    }
}

/** How many approved and waiting WhatsApp templates the team holds, and the way to them. */
@Composable
internal fun AccountsTemplatesLine(session: PageSession, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val read = readPage("channel-templates", actions.version) {
        clientsAccountOptional { session.get("$clientMarketingApi/outreach/templates?channel=whatsapp").rows(
            "templates") }
    }
    val templates = read.value ?: return
    var approved = 0
    var waiting = 0
    for (template in templates.filter { it.isNull("archivedAt") }) {
        val variants = template.rows("variants").filter { it.text("channel") == "whatsapp" }
        if (variants.any { it.text("approvalState") == "approved" }) approved += 1
        // The newest revision of each language is the one a person is waiting on.
        waiting += variants.groupBy { it.text("language") }.values
            .count { rows -> rows.maxBy { it.optInt("revision") }.text("approvalState") == "submitted" }
    }
    val line = accountsCount(session, "templates.channelLine.approved", approved)
    PageNote(when {
        approved == 0 && waiting == 0 -> label("templates.channelLine.none")
        waiting == 0 -> line
        else -> accountsCount(session, "templates.channelLine.approvedAndWaiting", waiting).replace("{{approved}}",
            line)
    })
    PageButton(label("templates.channelLine.open")) { session.open("/comms/outreach?tab=templates") }
}

/** A shared Gmail whose owner's access was lost: only the owner can reconnect it. */
@Composable
internal fun AccountsSharedMailNotice(session: PageSession, endpoint: JSONObject, actions: PageActions) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val read = readPage("own-accounts", actions.version) {
        session.get("/api/v1/identity/accounts?scope=me").rows("accounts")
    }
    val account = read.value.orEmpty().firstOrNull {
        it.text("kind") == "comms" && it.text("service") == "google" &&
            it.text("label").equals(endpoint.text("address"), true)
    }
    AccountsWarning(label("accounts.sharedMail.needsReconnecting") +
        if (account != null) "" else " " + label("accounts.sharedMail.askOwner"))
    if (account != null) PageButton(label("accounts.meta.reconnect")) {
        session.open("/settings/google/${segment(account.id)}")
    }
}
