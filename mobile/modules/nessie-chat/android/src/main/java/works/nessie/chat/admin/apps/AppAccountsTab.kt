package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

private val appsConnectorIds = listOf(
    "b0c7e6d2-7e2a-4f1a-9c3e-000000000005", "b0c7e6d2-7e2a-4f1a-9c3e-000000000006",
    "85f03a95-58ce-48db-848d-c8728e24ec85", "a752c238-2e4e-4ba4-9e12-90a5e288888b",
)

/** The accounts connected for this app, with what each may be repaired, changed or removed by its viewer. */
@Composable
internal fun AppAccountsTab(
    session: AdminSession, app: JSONObject, onReconnect: (JSONObject) -> Unit, onConnect: () -> Unit,
    onChanged: () -> Unit,
) {
    var editing by remember { mutableStateOf<JSONObject?>(null) }
    var disconnecting by remember { mutableStateOf<JSONObject?>(null) }
    var removed by remember(app.id) { mutableStateOf(emptySet<String>()) }
    val refreshed = remember { mutableStateMapOf<String, String>() }
    val refreshFailed = remember { mutableStateMapOf<String, String>() }
    val write = rememberAppsWrite(session)
    val connections = app.rows("connections").filterNot { it.id in removed }
    val available = app.appsBool("availableForNewConnections") != false
    val removable = connections.isNotEmpty() && connections.all { it.optBoolean("canDisconnect") }
    val ids = connections.map { it.id }
    var removeTargets by remember(app.id, removable, ids.toSet()) { mutableStateOf<List<String>?>(null) }

    fun toolset(row: JSONObject, full: Boolean) {
        write.run(session.adminText("apps.nativeTools.failed")) {
            session.post(
                "/api/v1/integrations/app-connections/${segment(row.id)}/toolset", appsBody("full" to full),
            )
            onChanged()
        }
    }
    fun refresh(row: JSONObject) {
        refreshed.remove(row.id)
        refreshFailed.remove(row.id)
        write.run(session.adminText("apps.detail.refreshFailed")) {
            val answer = session.post(
                "/api/v1/integrations/app-connections/${segment(row.id)}/refresh-capabilities",
            )
            when (answer.text("status")) {
                "connected" -> refreshed[row.id] =
                    session.adminText("apps.detail.capabilitiesUpdated", "count" to answer.optInt("toolCount"))
                "disabled" -> refreshFailed[row.id] =
                    session.adminText("apps.detail.capabilitiesRefreshDisabled")
                "connecting" -> refreshFailed[row.id] =
                    session.adminText("apps.detail.capabilitiesStillConnecting")
                else -> refreshFailed[row.id] = session.adminText("apps.detail.capabilitiesRefreshReconnect")
            }
            onChanged()
        }
    }

    AppsStack {
        if (connections.isEmpty()) {
            NessieEmptyState(
                session.adminText("apps.detail.noAccounts"),
                message = session.adminText("apps.detail.connectAccountBody"), icon = NessieIconName.Connections,
            )
        }
        connections.forEach { row ->
            key(row.id) {
                AppAccountCard(
                    session, app, row, write.busy, refreshed[row.id], refreshFailed[row.id],
                    onToolset = { toolset(row, it) }, onReconnect = { onReconnect(row) },
                    onRefresh = { refresh(row) }, onEdit = { editing = row },
                    onDisconnect = { disconnecting = row },
                )
            }
        }
        AppsFailure(write.failure)
        if (available && !app.optBoolean("managedByIntegration") && app.text("nessieApp") != "builtin") {
            AppMandatorySettings(session, app.id)
        }
        if (available) {
            AppsAction(
                if (connections.isEmpty()) session.adminText("apps.app.connect")
                else session.adminText("apps.detail.connectAnother"),
                onClick = onConnect,
            )
        }
        if (removable) {
            AppsAction(
                session.adminText("apps.detail.removeAllAccounts"), destructive = true, disabled = write.busy,
            ) { removeTargets = ids }
        }
    }
    NessieSheet(
        session.adminText("apps.audience.edit"), editing != null, { editing = null }, size = NessieSheetSize.Large,
    ) {
        val row = editing
        if (row != null) {
            AppAudienceEditor(
                session, row,
                onSaved = {
                    editing = null
                    onChanged()
                },
                onCancel = { editing = null },
            )
        }
    }
    // Confirming dismisses first, so the row is held here before the state is cleared.
    val leaving = disconnecting
    NessieConfirm(
        leaving != null,
        session.adminText("apps.detail.disconnectTitle", "name" to leaving?.text("displayName").orEmpty()),
        confirmTitle = session.adminText("apps.detail.disconnect"),
        cancelTitle = session.adminText("apps.connect.cancel"),
        onConfirm = {
            val row = leaving
            if (row != null) {
                write.run(session.adminText("apps.detail.disconnectError")) {
                    session.delete("/api/v1/integrations/app-connections/${segment(row.id)}")
                    onChanged()
                }
            }
        },
        onDismiss = { disconnecting = null },
        message = session.adminText("apps.detail.disconnectBody"),
    )
    val targets = removeTargets
    NessieConfirm(
        targets != null,
        session.adminText("apps.detail.removeTitle", "name" to app.text("displayName")),
        confirmTitle = session.adminText("apps.detail.removeAllAccounts"),
        cancelTitle = session.adminText("apps.connect.cancel"),
        onConfirm = {
            if (targets != null) write.run(session.adminText("apps.detail.removeError")) {
                try {
                    for (id in targets) {
                        session.delete("/api/v1/integrations/app-connections/${segment(id)}")
                        removed = removed + id
                    }
                } finally {
                    // The first removals still stand if a later account refuses.
                    onChanged()
                }
            }
        },
        onDismiss = { removeTargets = null },
        message = session.adminText("apps.detail.removeBody"),
    )
}

private fun appConnectedSince(session: AdminSession, iso: String): String? {
    val date = parseTime(iso) ?: return null
    val elapsed = (System.currentTimeMillis() - date.time) / 1000
    if (elapsed < 60) return session.adminText("apps.detail.connectedJustNow")
    if (elapsed >= 30 * 86_400) return session.adminText("apps.detail.connectedOn", "date" to session.appsDate(iso))
    return session.adminText("apps.detail.connectedAgo", "time" to appsRelative(iso))
}

@Composable
private fun AppAccountCard(
    session: AdminSession, app: JSONObject, row: JSONObject, busy: Boolean, refreshed: String?,
    refreshFailed: String?, onToolset: (Boolean) -> Unit, onReconnect: () -> Unit, onRefresh: () -> Unit,
    onEdit: () -> Unit, onDisconnect: () -> Unit,
) {
    val status = row.text("status")
    val words = session.appsConnectionState(status)
    val name = row.text("displayName")
    val lines = listOfNotNull(
        words.sentence, appConnectedSince(session, row.text("lastConnectedAt")),
        if (status == "disabled") session.adminText("apps.detail.switchedOffHelp") else null,
    )
    val canRefresh = row.optBoolean("canRefreshCapabilities")
    NessieSection {
        NessieListRow(
            row.appsText("accountLabel")?.let { "$name · $it" } ?: name, subtitle = lines.joinToString("\n"),
            accessory = NessieRowAccessory.Pill(words.label, words.tone), subtitleLines = 8,
        )
        if (!row.isNull("fullToolset") && canRefresh && app.id in appsConnectorIds) {
            val full = row.optBoolean("fullToolset")
            NessieSwitchRow(
                session.adminText("apps.nativeTools.tools"), full, onToolset,
                detail = if (full) session.adminText("apps.nativeTools.full")
                else session.adminText("apps.nativeTools.basic"),
                isBusy = busy,
            )
        }
    }
    row.appsText("errorMessage")?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    if (row.optBoolean("canReconnect") && status in listOf("error", "expired", "connecting")) {
        AppsAction(
            if (status == "connecting") session.adminText("apps.app.finishSetup")
            else session.adminText("apps.app.reconnect"),
            onClick = onReconnect,
        )
    }
    if (canRefresh) {
        AppsAction(
            if (busy) session.adminText("apps.detail.refreshing")
            else session.adminText("apps.detail.refreshCapabilities"),
            disabled = busy, onClick = onRefresh,
        )
    }
    refreshed?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Success) } }
    refreshFailed?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
    val canEdit = row.optBoolean("canDisconnect") && !app.optBoolean("managedByIntegration") &&
        row.text("scopeType") !in listOf("system", "organization")
    if (canEdit) AppsAction(session.adminText("apps.audience.edit"), onClick = onEdit)
    if (row.optBoolean("canDisconnect")) {
        AppsAction(
            session.adminText("apps.detail.disconnect"), destructive = true, disabled = busy,
            onClick = onDisconnect,
        )
    }
}

/** Changes who an account is for and the name it is told apart by. */
@Composable
private fun AppAudienceEditor(
    session: AdminSession, connection: JSONObject, onSaved: () -> Unit, onCancel: () -> Unit,
) {
    var label by remember { mutableStateOf(connection.text("accountLabel")) }
    var draft by remember {
        val scope = connection.text("scopeType")
        val custom = connection.obj("customAudience")
        mutableStateOf(
            AppAudienceDraft(
                choice = if (scope == "system" || scope == "organization") "user" else scope,
                scopeId = connection.text("scopeId"), userIds = custom.appsStrings("userIds"),
                projectIds = custom.appsStrings("projectIds"), allProjects = custom.optBoolean("allProjects"),
            ),
        )
    }
    val write = rememberAppsWrite(session)
    NessiePageMargin {
        NessieFormField(session.adminText("apps.nativeTools.account")) {
            NessieTextField(label, { label = it }, placeholder = session.adminText("apps.nativeTools.account"))
        }
    }
    AppAudienceForm(session, draft) { draft = it }
    AppsFailure(write.failure)
    AppsAction(
        session.adminText("apps.audience.save"), variant = NessieButtonVariant.Primary, disabled = !draft.ready,
        loading = write.busy,
    ) {
        val body = appsBody("scopeType" to draft.choice, "accountLabel" to label.trim())
        if (draft.choice == "project" || draft.choice == "channel") body.put("scopeId", draft.scopeId)
        if (draft.choice == "custom") body.put("customAudience", draft.custom())
        write.run(session.adminText("apps.audience.failed")) {
            session.put("/api/v1/integrations/app-connections/${segment(connection.id)}/audience", body)
            onSaved()
        }
    }
    AppsAction(session.adminText("apps.connect.cancel"), disabled = write.busy, onClick = onCancel)
}
