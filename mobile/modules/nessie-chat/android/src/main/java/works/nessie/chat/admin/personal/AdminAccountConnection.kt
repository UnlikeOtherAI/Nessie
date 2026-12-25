package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val ADMIN_CONNECTIONS_PATH = "/api/v1/comms/connections"
private val adminProviderNames = mapOf("google" to "Google", "microsoft" to "Microsoft", "slack" to "Slack")

/** What a connection's page reads at once; the extras are null when they could not be read. */
internal class AdminConnectionRead(
    val connections: List<JSONObject>, val detail: JSONObject?, val providers: JSONObject?,
    val grants: List<JSONObject>,
)

private suspend fun adminOptional(session: AdminSession, path: String): JSONObject? = try {
    session.get(path)
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    null
}

/** A Google, Microsoft or Slack connection: sync state, permissions, calendar assistance and removal. */
@Composable
internal fun AdminAccountConnection(
    session: AdminSession, connectionId: String, reviewPermissions: Boolean, review: (Boolean) -> Unit,
) {
    val actions = rememberActions()
    AdminPersonalLoad(
        session, "admin-connection-$connectionId", actions.version,
        load = {
            AdminConnectionRead(
                session.get(ADMIN_CONNECTIONS_PATH).rows("connections"),
                adminOptional(session, "$ADMIN_CONNECTIONS_PATH/${segment(connectionId)}"),
                adminOptional(session, "/api/v1/comms/providers"),
                adminOptional(session, ADMIN_SEND_GRANTS_PATH)?.rows("grants").orEmpty())
        },
        failure = session.adminText("settingsConnections.accountPage.loadError"),
    ) { read ->
        val row = read.connections.firstOrNull { it.id == connectionId }
        if (row != null) AdminConnectionPage(session, row, read, reviewPermissions, review, actions)
    }
    AdminPersonalProblem(actions.error)
}

private fun adminUsable(capabilities: List<JSONObject>, id: String): Boolean =
    capabilities.any { it.id == id && it.optBoolean("granted") && !it.optBoolean("blocked") }

@Composable
private fun AdminConnectionPage(
    session: AdminSession, row: JSONObject, read: AdminConnectionRead, reviewPermissions: Boolean,
    review: (Boolean) -> Unit, actions: PageActions,
) {
    var assisting by remember { mutableStateOf(false) }
    val provider = row.text("provider")
    val name = adminProviderNames[provider] ?: provider
    val hasCatalog = provider == "google" || provider == "microsoft"
    val capabilities = read.detail?.rows("capabilities").orEmpty()
    val active = row.text("status") == "active"
    val disconnected = row.text("status") == "disconnected"
    val calendarWrite = active && adminUsable(capabilities, "calendar.write")
    val canGrant = provider == "google" && read.detail != null &&
        (calendarWrite || read.grants.any { it.text("connectionId") == row.id })

    AdminConnectionStatus(session, row, hasCatalog, name)
    AdminConnectionActions(session, row, name, disconnected, actions)
    val mail = active && provider == "google" && adminUsable(capabilities, "gmail.read")
    val permissions = hasCatalog && capabilities.isNotEmpty()
    if (mail || permissions || canGrant) {
        NessieSection {
            if (mail) {
                NessieListRow(
                    session.adminText("settingsConnections.card.openMail"),
                    leading = NessieRowLeading.Icon(NessieIconName.Mail),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open("/mail/gmail/" + segment(row.id)) })
            }
            if (permissions) {
                NessieListRow(
                    session.adminText("settingsConnections.permissions.title"),
                    subtitle = session.adminText("settingsConnections.permissions.description"),
                    accessory = NessieRowAccessory.Chevron, subtitleLines = 4, onClick = { review(true) })
            }
            if (canGrant) {
                NessieListRow(
                    session.adminText("settingsConnections.send.acting"),
                    accessory = NessieRowAccessory.Chevron, onClick = { assisting = true })
            }
        }
    }
    AdminConnectionResources(session, row, read.detail, actions)
    AdminConnectionRemoval(session, row.id, name, actions, disconnected)
    NessieSheet(
        session.adminText("settingsConnections.permissions.title"), reviewPermissions, { review(false) },
        size = NessieSheetSize.Large,
    ) {
        AdminConnectionPermissions(session, row, capabilities, read.providers, actions)
    }
    NessieSheet(
        session.adminText("settingsConnections.send.acting"), assisting, { assisting = false },
        size = NessieSheetSize.Large,
    ) {
        AdminCalendarGrants(session, row, read.grants, calendarWrite, actions)
    }
}

private fun adminIncluded(session: AdminSession, total: Int, synced: Int): String = when {
    total == 1 && synced == 1 -> session.adminText("settingsConnections.card.resourcesOneIncluded")
    total == 1 -> session.adminText("settingsConnections.card.resourcesOneExcluded")
    synced == total ->
        session.adminText("settingsConnections.card.resourcesAllIncluded", "count" to total)
    synced == 0 -> session.adminText("settingsConnections.card.resourcesNoneIncluded", "count" to total)
    else -> session.adminText(
        "settingsConnections.card.resourcesSomeIncluded", "included" to synced, "total" to total)
}

@Composable
private fun AdminConnectionStatus(
    session: AdminSession, row: JSONObject, hasCatalog: Boolean, name: String,
) {
    val completed = row.text("initialSyncCompletedAt")
    val synced = row.text("lastSuccessfulSyncAt")
    val scopes = row.optJSONArray("grantedScopes")
    NessieSection(title = session.adminText("settingsConnections.card.statusData")) {
        NessieListRow(
            if (hasCatalog) {
                session.adminText("settingsConnections.card.providerManaged", "provider" to name)
            } else {
                (0 until (scopes?.length() ?: 0)).joinToString(", ") { scopes?.optString(it).orEmpty() }
            },
            titleLines = 6)
        NessieValueRow(
            session.adminText("settingsConnections.card.importedHistory"),
            if (completed.isEmpty()) session.adminText("settingsConnections.card.importPending")
            else session.adminText(
                "settingsConnections.card.importedAt", "date" to adminPersonalWhen(session, completed)))
        NessieValueRow(
            session.adminText("settingsConnections.card.lastSync"),
            if (synced.isEmpty()) session.adminText("settingsConnections.card.never")
            else adminPersonalWhen(session, synced))
        val total = row.optInt("resourceCount")
        if (total > 0) {
            NessieValueRow(
                session.adminText("settingsConnections.card.includedResources"),
                adminIncluded(session, total, row.optInt("syncedResourceCount")))
        }
    }
}

@Composable
private fun AdminConnectionActions(
    session: AdminSession, row: JSONObject, name: String, disconnected: Boolean, actions: PageActions,
) {
    val host = LocalClientsAccountAuthorization.current
    AdminPersonalButtons {
        if (row.text("status") != "active") {
            NessieButton(
                session.adminText("settingsConnections.card.signInAgain", "provider" to name),
                {
                    if (host != null) {
                        actions.adminSave(
                            session, "sign-in",
                            session.adminText("settingsConnections.permissions.requestError"),
                        ) {
                            adminAuthorizeConsent(
                                session, host, row.text("provider"), emptyList(), connectionId = row.id)
                        }
                    }
                },
                variant = NessieButtonVariant.Primary, isLoading = actions.busy == "sign-in")
        }
        NessieButton(
            session.adminText("settingsConnections.card.resync"),
            {
                actions.adminSave(session, "resync") {
                    session.post("$ADMIN_CONNECTIONS_PATH/${segment(row.id)}/resync")
                }
            },
            icon = NessieIconName.Refresh, isLoading = actions.busy == "resync", enabled = !disconnected)
    }
}

/** The channels, labels and folders a connection brings in. */
@Composable
private fun AdminConnectionResources(
    session: AdminSession, row: JSONObject, detail: JSONObject?, actions: PageActions,
) {
    NessieSectionHeader(session.adminText("settingsConnections.card.includedResources"))
    val resources = detail?.rows("resources").orEmpty()
    if (detail == null) {
        NessiePageMargin {
            NessieNotice(
                session.adminText("settingsConnections.card.resourcesError"), tone = NessieTone.Danger)
        }
    } else if (resources.isEmpty()) {
        NessieEmptyState(session.adminText("settingsConnections.card.resourcesEmpty"))
    } else {
        NessieSection {
            resources.forEach { resource ->
                key(resource.id) {
                    val subtitle = listOf(resource.text("resourceType"), resource.text("visibility"))
                        .filter { it.isNotEmpty() }.joinToString(" · ")
                    NessieSwitchRow(
                        resource.text("name").ifEmpty { resource.text("externalId") },
                        resource.optBoolean("syncEnabled"),
                        { enabled ->
                            actions.adminSave(session, resource.id) {
                                val change = JSONObject().put("resourceId", resource.id)
                                    .put("syncEnabled", enabled)
                                session.patch(
                                    "$ADMIN_CONNECTIONS_PATH/${segment(row.id)}/resources",
                                    JSONObject().put("resources", JSONArray().put(change)))
                            }
                        },
                        detail = subtitle, isBusy = actions.busy == resource.id,
                        lockedReason = if (resource.optBoolean("userHasAccess")) null else subtitle)
                }
            }
        }
    }
}

/** Disconnect keeps what was imported; deleting the imported data is its own act. */
@Composable
private fun AdminConnectionRemoval(
    session: AdminSession, connectionId: String, provider: String, actions: PageActions, disconnected: Boolean,
) {
    var disconnecting by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }

    fun remove(suffix: String) {
        actions.adminSave(session) {
            session.delete("$ADMIN_CONNECTIONS_PATH/${segment(connectionId)}$suffix")
        }
    }

    AdminPersonalButtons {
        NessieButton(
            session.adminText("settingsConnections.card.disconnect"), { disconnecting = true },
            destructive = true, enabled = !disconnected)
        NessieButton(
            session.adminText("settingsConnections.card.deleteImported"), { deleting = true },
            destructive = true)
    }
    NessieConfirm(
        disconnecting,
        session.adminText("settingsConnections.card.disconnectTitle", "provider" to provider),
        session.adminText("settingsConnections.card.disconnect"), session.adminText("common.cancel"),
        onConfirm = {
            disconnecting = false
            remove("")
        },
        onDismiss = { disconnecting = false },
        message = session.adminText("settingsConnections.card.disconnectBody", "provider" to provider) +
            " " + session.adminText("settingsConnections.card.disconnectPreservesImported"),
    )
    NessieConfirm(
        deleting, session.adminText("settingsConnections.card.deleteTitle"),
        session.adminText("settingsConnections.card.deleteImported"), session.adminText("common.cancel"),
        onConfirm = {
            deleting = false
            remove("/data")
        },
        onDismiss = { deleting = false },
        message = session.adminText("settingsConnections.card.deleteBody"),
    )
}
