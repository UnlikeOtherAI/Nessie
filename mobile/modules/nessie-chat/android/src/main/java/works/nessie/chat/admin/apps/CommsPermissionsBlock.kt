package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** What the account lets agents do: granted at the provider, declined there, or blocked here. */
@Composable
internal fun CommsPermissionsBlock(
    session: AdminSession, provider: String, connectionId: String, capabilities: List<JSONObject>,
    onChanged: () -> Unit,
) {
    var rows by remember { mutableStateOf(capabilities) }
    var approval by remember { mutableStateOf<JSONObject?>(null) }
    val write = rememberAppsWrite(session)
    val microsoft = provider == "microsoft"
    val blocked = rows.filter { it.optBoolean("blocked") }.map { it.id }

    LaunchedEffect(provider) {
        approval = try {
            session.get("/api/v1/comms/providers").rows("providers")
                .firstOrNull { it.text("provider") == provider }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            null
        }
    }

    fun approved(id: String): Boolean = approval?.let { AppsConsent.approved(it, id) } == true
    val catalogue = if (microsoft) {
        AppsConsent.microsoft.filter { it != AppsConsent.ADMIN_ONLY }
    } else {
        AppsConsent.google
    }
    val all = catalogue.filter(::approved)

    fun request(selection: List<String>) {
        val ids = selection.filter(::approved)
        if (ids.isEmpty()) return
        write.run(session.adminText("settingsConnections.permissions.requestError")) {
            val answer = session.post(
                "/api/v1/comms/connections/$provider/start",
                appsBody("connectionId" to connectionId, "capabilities" to appsArray(ids)),
            )
            session.openExternal(answer.text("authorizeUrl"))
        }
    }
    fun toggle(id: String, isBlocked: Boolean) {
        val next = if (isBlocked) blocked.filter { it != id } else blocked + id
        write.run(session.adminText("settingsConnections.permissions.requestError")) {
            val answer = session.patch(
                "/api/v1/comms/connections/${segment(connectionId)}/capabilities",
                appsBody("disabledCapabilities" to appsArray(next)),
            )
            val changed = answer.rows("capabilities")
            if (changed.isNotEmpty()) rows = changed
            onChanged()
        }
    }

    AppsStack {
        AppsProse(session.adminText("settingsConnections.permissions.description"))
        AppsAction(
            when {
                write.busy -> session.adminText("settingsConnections.google.opening")
                microsoft -> session.adminText("settingsConnections.microsoftPage.grantAll")
                else -> session.adminText("settingsConnections.googlePage.grantAll")
            },
            variant = NessieButtonVariant.Primary, disabled = write.busy || all.isEmpty(),
        ) { request(all) }
        if (blocked.isNotEmpty()) {
            NessiePageMargin {
                NessieNotice(
                    if (microsoft) session.adminText("settingsConnections.microsoftPage.localBlocks")
                    else session.adminText("settingsConnections.googlePage.localBlocks"),
                )
            }
        }
        AppsFailure(write.failure)
        rows.forEach { capability ->
            key(capability.id) {
                CommsCapabilityRow(
                    session, provider, capability, approved(capability.id), write.busy,
                    onToggle = { toggle(capability.id, capability.optBoolean("blocked")) },
                    onRequest = { request(listOf(capability.id)) },
                )
            }
        }
    }
}

private fun commsRiskLabel(session: AdminSession, risk: String): String = when (risk) {
    "write" -> session.adminText("settingsConnections.permissions.write")
    "send" -> session.adminText("settingsConnections.permissions.send")
    else -> session.adminText("settingsConnections.permissions.read")
}

@Composable
private fun CommsCapabilityRow(
    session: AdminSession, provider: String, capability: JSONObject, available: Boolean, busy: Boolean,
    onToggle: () -> Unit, onRequest: () -> Unit,
) {
    val id = capability.id
    val granted = capability.optBoolean("granted")
    val blocked = capability.optBoolean("blocked")
    val declined = capability.optBoolean("declined")
    val declinedWord = if (provider == "microsoft") {
        session.adminText("settingsConnections.microsoftPage.declined")
    } else {
        session.adminText("settingsConnections.permissions.declined")
    }
    val meta = appsJoin(
        commsRiskLabel(session, capability.text("risk")),
        if (granted && !blocked) session.adminText("settingsConnections.permissions.granted") else null,
        if (blocked) session.adminText("settingsConnections.permissions.blockedHere") else null,
        if (declined) declinedWord else null,
        if (available) null else session.adminText("settingsConnections.permissions.notAvailable"),
    )
    val notes = listOfNotNull(
        AppsConsent.detail(session, provider, id),
        if (available) null else session.adminText("settingsConnections.permissions.notEnabled"),
        if (capability.optBoolean("adminConsent") && !granted) {
            session.adminText("settingsConnections.microsoftPage.adminApproval")
        } else {
            null
        },
    )
    NessieSection {
        NessieListRow(
            AppsConsent.label(session, provider, id), subtitle = notes.joinToString("\n"), meta = meta,
            titleLines = 3, subtitleLines = 10,
        )
    }
    if (!available) return
    if (granted) {
        AppsAction(
            if (blocked) session.adminText("settingsConnections.permissions.unblock")
            else session.adminText("settingsConnections.permissions.block"),
            disabled = busy, onClick = onToggle,
        )
    } else {
        AppsAction(
            if (declined) session.adminText("settingsConnections.permissions.askAgain")
            else session.adminText("settingsConnections.permissions.grant"),
            disabled = busy, onClick = onRequest,
        )
    }
}
