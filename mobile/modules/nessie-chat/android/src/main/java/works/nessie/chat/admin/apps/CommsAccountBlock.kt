package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** A Google, Microsoft or Slack account's status, permissions, included channels and removal. */
@Composable
internal fun CommsAccountBlock(
    session: AdminSession, connectionId: String, showPermissions: Boolean, onShowPermissions: (Boolean) -> Unit,
) {
    AppsRead(
        session, "comms-$connectionId", { session.get("/api/v1/comms/connections") },
        session.adminText("settingsConnections.accountPage.loadError"),
    ) { data, reload ->
        data.rows("connections").firstOrNull { it.id == connectionId }?.let { row ->
            CommsConnectionControls(session, row, reload, showPermissions, onShowPermissions)
        }
    }
}

private fun commsProviderName(provider: String): String = when (provider) {
    "google" -> "Google"
    "microsoft" -> "Microsoft"
    else -> "Slack"
}

private fun commsUsable(capabilities: List<JSONObject>, id: String): Boolean =
    capabilities.any { it.id == id && it.optBoolean("granted") && !it.optBoolean("blocked") }

@Composable
private fun CommsConnectionControls(
    session: AdminSession, connection: JSONObject, onChanged: () -> Unit, showPermissions: Boolean,
    onShowPermissions: (Boolean) -> Unit,
) {
    var detail by remember(connection.id) { mutableStateOf<JSONObject?>(null) }
    var detailFailed by remember(connection.id) { mutableStateOf(false) }
    var grants by remember(connection.id) { mutableStateOf(emptyList<JSONObject>()) }
    var showingGrants by remember { mutableStateOf(false) }
    var disconnecting by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    val write = rememberAppsWrite(session)

    val provider = connection.text("provider")
    val providerName = commsProviderName(provider)
    val path = "/api/v1/comms/connections/${segment(connection.id)}"
    val disconnected = connection.text("status") == "disconnected"
    val capabilities = detail?.rows("capabilities").orEmpty()
    val canAddGrant = connection.text("status") == "active" && commsUsable(capabilities, "calendar.write")
    val canGrant = provider == "google" && detail != null &&
        (canAddGrant || grants.any { it.text("connectionId") == connection.id })

    LaunchedEffect(connection.id, turn) {
        detailFailed = false
        try {
            detail = session.get(path)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            detailFailed = true
        }
        if (provider == "google") {
            grants = try {
                session.get("/api/v1/comms/gmail/send-grants").rows("grants")
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                emptyList()
            }
        }
    }

    fun remove(target: String) {
        write.run(session.adminText("common.forms.actionFailed")) {
            session.delete(target)
            onChanged()
            turn++
        }
    }

    AppsStack {
        CommsStatus(session, connection, providerName)
        AppsFailure(write.failure)
        CommsActions(
            session, connection, capabilities, write, canGrant, onChanged,
            onPermissions = { onShowPermissions(true) }, onGrants = { showingGrants = true },
        )
        CommsResources(session, detail, detailFailed, write.busy, onRetry = { turn++ }) { resource, enabled ->
            write.run(session.adminText("common.forms.actionFailed")) {
                val change = appsBody("resourceId" to resource, "syncEnabled" to enabled)
                session.patch("$path/resources", appsBody("resources" to JSONArray().put(change)))
                turn++
            }
        }
        AppsAction(
            session.adminText("settingsConnections.card.disconnect"), destructive = true,
            disabled = disconnected || write.busy,
        ) { disconnecting = true }
        AppsAction(
            session.adminText("settingsConnections.card.deleteImported"), destructive = true,
            disabled = write.busy,
        ) { deleting = true }
    }
    NessieConfirm(
        disconnecting,
        session.adminText("settingsConnections.card.disconnectTitle", "provider" to providerName),
        confirmTitle = session.adminText("settingsConnections.card.disconnect"),
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = { remove(path) }, onDismiss = { disconnecting = false },
        message = session.adminText("settingsConnections.card.disconnectBody", "provider" to providerName) +
            " " + session.adminText("settingsConnections.card.disconnectPreservesImported"),
    )
    NessieConfirm(
        deleting,
        session.adminText("settingsConnections.card.deleteTitle"),
        confirmTitle = session.adminText("settingsConnections.card.deleteImported"),
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = { remove("$path/data") }, onDismiss = { deleting = false },
        message = session.adminText("settingsConnections.card.deleteBody"),
    )
    NessieSheet(
        session.adminText("settingsConnections.permissions.title"), showPermissions,
        { onShowPermissions(false) }, size = NessieSheetSize.Large,
    ) {
        key(detail != null) {
            CommsPermissionsBlock(session, provider, connection.id, capabilities) { turn++ }
        }
    }
    NessieSheet(
        session.adminText("settingsConnections.send.acting"), showingGrants, { showingGrants = false },
        size = NessieSheetSize.Large,
    ) {
        SendGrantsBlock(session, connection, grants, canAddGrant) { turn++ }
    }
}

@Composable
private fun CommsStatus(session: AdminSession, connection: JSONObject, providerName: String) {
    val provider = connection.text("provider")
    val imported = connection.text("initialSyncCompletedAt")
    val synced = connection.text("lastSuccessfulSyncAt")
    NessieSection {
        NessieListRow(
            session.adminText("settingsConnections.card.statusData"),
            subtitle = if (provider == "google" || provider == "microsoft") {
                session.adminText("settingsConnections.card.providerManaged", "provider" to providerName)
            } else {
                connection.appsStrings("grantedScopes").joinToString(", ")
            },
            subtitleLines = 8,
        )
        NessieValueRow(
            session.adminText("settingsConnections.card.importedHistory"),
            if (imported.isEmpty()) {
                session.adminText("settingsConnections.card.importPending")
            } else {
                session.adminText(
                    "settingsConnections.card.importedAt", "date" to session.appsDateTime(imported),
                )
            },
        )
        NessieValueRow(
            session.adminText("settingsConnections.card.lastSync"),
            if (synced.isEmpty()) session.adminText("settingsConnections.card.never")
            else session.appsDateTime(synced),
        )
        if (connection.optInt("resourceCount") > 0) {
            NessieValueRow(
                session.adminText("settingsConnections.card.includedResources"),
                commsResourceSummary(session, connection),
            )
        }
    }
}

private fun commsResourceSummary(session: AdminSession, connection: JSONObject): String {
    val total = connection.optInt("resourceCount")
    val included = connection.optInt("syncedResourceCount")
    return when {
        total == 1 && included == 1 -> session.adminText("settingsConnections.card.resourcesOneIncluded")
        total == 1 -> session.adminText("settingsConnections.card.resourcesOneExcluded")
        included == total ->
            session.adminText("settingsConnections.card.resourcesAllIncluded", "count" to total)
        included == 0 -> session.adminText("settingsConnections.card.resourcesNoneIncluded", "count" to total)
        else -> session.adminText(
            "settingsConnections.card.resourcesSomeIncluded", "included" to included, "total" to total,
        )
    }
}

@Composable
private fun CommsActions(
    session: AdminSession, connection: JSONObject, capabilities: List<JSONObject>, write: AppsWrite,
    canGrant: Boolean, onChanged: () -> Unit, onPermissions: () -> Unit, onGrants: () -> Unit,
) {
    val provider = connection.text("provider")
    val hasCatalog = provider == "google" || provider == "microsoft"
    val path = "/api/v1/comms/connections/${segment(connection.id)}"
    if (connection.text("status") != "active") {
        AppsAction(
            session.adminText(
                "settingsConnections.card.signInAgain", "provider" to commsProviderName(provider),
            ),
            variant = NessieButtonVariant.Primary, disabled = write.busy,
        ) {
            write.run(session.adminText("settingsConnections.permissions.requestError")) {
                val answer = session.post(
                    "/api/v1/comms/connections/$provider/start", appsBody("connectionId" to connection.id),
                )
                session.openExternal(answer.text("authorizeUrl"))
            }
        }
    } else if (provider == "google" && commsUsable(capabilities, "gmail.read")) {
        AppsAction(session.adminText("settingsConnections.card.openMail")) {
            session.open("/mail/gmail/${segment(connection.id)}")
        }
    }
    AppsAction(
        if (write.busy) session.adminText("settingsConnections.card.resyncing")
        else session.adminText("settingsConnections.card.resync"),
        disabled = connection.text("status") == "disconnected" || write.busy,
    ) {
        write.run(session.adminText("common.forms.actionFailed")) {
            session.post("$path/resync")
            onChanged()
        }
    }
    if ((hasCatalog && capabilities.isNotEmpty()) || canGrant) {
        NessieSection {
            if (hasCatalog && capabilities.isNotEmpty()) {
                NessieListRow(
                    session.adminText("settingsConnections.permissions.title"),
                    subtitle = session.adminText("settingsConnections.permissions.description"),
                    accessory = NessieRowAccessory.Chevron, subtitleLines = 4, onClick = onPermissions,
                )
            }
            if (canGrant) {
                NessieListRow(
                    session.adminText("settingsConnections.send.acting"),
                    accessory = NessieRowAccessory.Chevron, onClick = onGrants,
                )
            }
        }
    }
}

@Composable
private fun CommsResources(
    session: AdminSession, detail: JSONObject?, failed: Boolean, busy: Boolean, onRetry: () -> Unit,
    onInclude: (String, Boolean) -> Unit,
) {
    val rows = detail?.rows("resources").orEmpty()
    NessieSectionHeader(session.adminText("settingsConnections.card.includedResources"))
    if (failed) {
        NessieErrorState(
            session.adminText("settingsConnections.card.resourcesError"), layout = NessieStateLayout.Inline,
            onRetry = onRetry,
        )
    } else if (detail == null) {
        NessieSpinner(label = session.adminText("settingsConnections.card.resourcesLoading"))
    } else if (rows.isEmpty()) {
        AppsProse(session.adminText("settingsConnections.card.resourcesEmpty"))
    } else {
        NessieSection {
            rows.forEach { resource ->
                key(resource.id) {
                    val title = resource.appsText("name") ?: resource.text("externalId")
                    val line = appsJoin(resource.appsText("resourceType"), resource.appsText("visibility"))
                    val included = resource.optBoolean("syncEnabled")
                    if (resource.optBoolean("userHasAccess")) {
                        NessieSwitchRow(
                            title, included, { if (!busy) onInclude(resource.id, it) }, detail = line,
                        )
                    } else {
                        NessieListRow(
                            title, subtitle = line,
                            accessory = NessieRowAccessory.Value(
                                if (included) session.adminText("settings.common.enabled")
                                else session.adminText("settings.common.disabled"),
                            ),
                        )
                    }
                }
            }
        }
    }
}
