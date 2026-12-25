package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val CONNECTIONS = "/api/v1/executors/browser-cloud/connections"

/**
 * The one Browserbase account behind the cloud browsers of this Nessie installation.
 * The provider's rate is set in UnlikeOtherAI, and the page links there.
 */
@Composable
internal fun AdvancedCloudBrowsersScreen(session: AdminSession) {
    val actions = rememberAdvancedActions(session)
    AdminScreen(
        session.page, session.adminText("browserCloud.platform.title"), onRefresh = { actions.refresh() },
    ) {
        AdvancedNotice(session.adminText("browserCloud.platform.operatorHelp"))
        AdvancedOutcome(actions)
        AdvancedRead(
            session, "connections", session.adminText("browserCloud.cloud.accountsLoadFailed"),
            version = actions.version, load = { session.get(CONNECTIONS) },
        ) { answer ->
            Connection(
                session, actions, answer.rows("connections").firstOrNull { it.text("scope") == "platform" },
                answer.text("billingAdministrationUrl"),
            )
        }
    }
}

@Composable
private fun Connection(session: AdminSession, actions: AdvancedActions, account: JSONObject?, billing: String) {
    var connecting by remember { mutableStateOf(false) }
    var disconnecting by remember { mutableStateOf(false) }
    val status = account?.text("status").orEmpty()
    val connect = when {
        status == "active" -> session.adminText("browserCloud.connection.replace")
        account == null -> session.adminText("browserCloud.connection.connect")
        else -> session.adminText("browserCloud.connection.reconnect")
    }
    NessieSection {
        NessieListRow(
            session.adminText("browserCloud.platform.title"), subtitle = usage(session, account), subtitleLines = 4,
            accessory = when (status) {
                "active" ->
                    NessieRowAccessory.Pill(session.adminText("browserCloud.cloud.connected"), NessieTone.Success)
                "needs_attention" ->
                    NessieRowAccessory.Pill(session.adminText("browserCloud.cloud.needsAttention"), NessieTone.Warning)
                else ->
                    NessieRowAccessory.Pill(session.adminText("browserCloud.cloud.disconnected"), NessieTone.Neutral)
            },
        )
        if (billing.isNotEmpty()) NessieListRow(
            session.adminText("browserCloud.platform.manageTariff"), subtitleLines = 4,
            subtitle = session.adminText("browserCloud.platform.billingHelp"),
            accessory = NessieRowAccessory.Chevron, onClick = { session.openExternal(billing) },
        )
    }
    AdvancedButton(connect, variant = NessieButtonVariant.Primary) { connecting = true }
    if (account != null && status != "disabled") AdvancedButton(
        session.adminText("browserCloud.cloud.disconnect"), destructive = true,
        loading = actions.busy == "disconnect",
    ) { disconnecting = true }
    NessieSheet(connect, connecting, { connecting = false }, size = NessieSheetSize.Large) {
        BrowserKey(session, account, connect) { notice ->
            connecting = false
            actions.refresh()
            actions.notice = notice
        }
    }
    NessieConfirm(
        isPresented = disconnecting, title = session.adminText("browserCloud.cloud.disconnectTitle"),
        confirmTitle = session.adminText("browserCloud.cloud.disconnect"),
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = {
            disconnecting = false
            actions.run("disconnect", session.adminText("browserCloud.cloud.disconnectFailed")) {
                session.delete(CONNECTIONS + "/" + segment(account?.id.orEmpty()))
                actions.refresh()
            }
        },
        onDismiss = { disconnecting = false },
        message = session.adminText("browserCloud.platform.disconnectWarning"), destructive = true,
    )
}

private fun usage(session: AdminSession, account: JSONObject?): String? {
    if (account == null) return null
    val copy = AdvancedCopy(session)
    return session.adminText(
        "browserCloud.platform.usageStatus", "running" to copy.number(account.advancedCount("liveSessions")),
        "pending" to copy.number(account.advancedCount("pendingBillingSessions")),
        "review" to copy.number(account.advancedCount("reconciliationSessions")),
    )
}

/** Checks and keeps the provider's key. The key stays in this view until the server has it. */
@Composable
private fun BrowserKey(session: AdminSession, account: JSONObject?, title: String, saved: (String) -> Unit) {
    val actions = rememberAdvancedActions(session)
    var key by remember { mutableStateOf("") }
    var project by remember { mutableStateOf(account?.text("projectId").orEmpty()) }
    var tried by remember { mutableStateOf(false) }
    val connected = account?.text("status") == "active"
    fun missing(text: String): String? =
        if (tried && text.isBlank()) session.adminText("common.required") else null
    AdvancedNotice(session.adminText("browserCloud.platform.keyHelp"))
    AdvancedOutcome(actions)
    AdvancedInput(
        session.adminText("browserCloud.connection.apiKey"), key, { key = it },
        placeholder = when {
            connected -> session.adminText("browserCloud.connection.replaceKeyPlaceholder")
            account == null -> session.adminText("browserCloud.connection.keyPrefix")
            else -> session.adminText("browserCloud.connection.reconnectPlaceholder")
        },
        required = true, help = session.adminText("browserCloud.connection.storedKeyHelp"), error = missing(key),
        secure = true,
    )
    AdvancedInput(
        session.adminText("browserCloud.platform.projectId"), project, { project = it }, required = true,
        help = session.adminText("browserCloud.platform.verifyHelp"), error = missing(project), code = true,
    )
    AdvancedButton(
        if (actions.busy == null) title else session.adminText("browserCloud.connection.verify"),
        variant = NessieButtonVariant.Primary, loading = actions.busy != null,
    ) {
        tried = true
        if (key.isNotBlank() && project.isNotBlank()) actions.run(
            "save", session.adminText("browserCloud.connection.keyFailed"), exactly = true,
        ) {
            session.post(
                CONNECTIONS,
                JSONObject().put("apiKey", key.trim()).put("projectId", project.trim()).put("scope", "platform"),
            )
            key = ""
            saved(
                when {
                    connected -> session.adminText("browserCloud.connection.keyReplaced")
                    account == null -> session.adminText("browserCloud.connection.connected")
                    else -> session.adminText("browserCloud.connection.reconnected")
                },
            )
        }
    }
}
