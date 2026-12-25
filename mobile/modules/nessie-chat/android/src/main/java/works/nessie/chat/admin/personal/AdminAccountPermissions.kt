package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** What each permission of a Google or Microsoft account lets agents do, with grant and block controls. */
@Composable
internal fun AdminConnectionPermissions(
    session: AdminSession, row: JSONObject, capabilities: List<JSONObject>, providers: JSONObject?,
    actions: PageActions,
) {
    val host = LocalClientsAccountAuthorization.current
    val provider = row.text("provider")
    val microsoft = provider == "microsoft"
    val entry = providers?.rows("providers")?.firstOrNull { it.text("provider") == provider }
    val approved: (String) -> Boolean = { id ->
        val list = entry?.optJSONArray("approvedCapabilities")
        list == null || (0 until list.length()).any { list.optString(it) == id }
    }
    val blocked = capabilities.filter { it.optBoolean("blocked") }.map { it.id }
    val grantable = AccountConnections.selfGrantable(provider).map { it.id }.filter { approved(it) }
    val failed = session.adminText("settingsConnections.permissions.requestError")

    fun request(selection: List<String>) {
        val ids = selection.filter { approved(it) }
        if (ids.isEmpty() || host == null) return
        actions.adminSave(session, "grant", failed) {
            adminAuthorizeConsent(session, host, provider, ids, connectionId = row.id)
        }
    }

    AdminPersonalHint(session.adminText("settingsConnections.permissions.description"))
    AdminPersonalButtons {
        NessieButton(
            if (microsoft) session.adminText("settingsConnections.microsoftPage.grantAll")
            else session.adminText("settingsConnections.googlePage.grantAll"),
            { request(grantable) }, variant = NessieButtonVariant.Primary,
            isLoading = actions.busy == "grant", enabled = grantable.isNotEmpty())
    }
    if (blocked.isNotEmpty()) {
        NessiePageMargin {
            NessieNotice(
                if (microsoft) session.adminText("settingsConnections.microsoftPage.localBlocks")
                else session.adminText("settingsConnections.googlePage.localBlocks"))
        }
    }
    AdminPersonalProblem(actions.error)
    capabilities.forEach { capability ->
        key(capability.id) {
            val isBlocked = capability.optBoolean("blocked")
            NessieSection {
                NessieListRow(
                    adminCapabilityWord(session, microsoft, capability.id, "label"),
                    subtitle = adminCapabilityDetail(session, microsoft, capability, approved(capability.id)),
                    titleLines = 2, subtitleLines = 10)
                if (approved(capability.id)) {
                    if (capability.optBoolean("granted")) {
                        NessieListRow(
                            if (isBlocked) session.adminText("settingsConnections.permissions.unblock")
                            else session.adminText("settingsConnections.permissions.block"),
                            leading = NessieRowLeading.Icon(NessieIconName.Lock),
                            onClick = {
                                val next = if (isBlocked) blocked - capability.id else blocked + capability.id
                                actions.adminSave(session, failure = failed) {
                                    session.patch(
                                        "/api/v1/comms/connections/${segment(row.id)}/capabilities",
                                        JSONObject().put("disabledCapabilities", JSONArray(next)))
                                }
                            })
                    } else {
                        NessieListRow(
                            if (capability.optBoolean("declined")) {
                                session.adminText("settingsConnections.permissions.askAgain")
                            } else {
                                session.adminText("settingsConnections.permissions.grant")
                            },
                            leading = NessieRowLeading.Icon(NessieIconName.Key),
                            onClick = { request(listOf(capability.id)) })
                    }
                }
            }
        }
    }
}

private fun adminCapabilityWord(session: AdminSession, microsoft: Boolean, id: String, part: String): String =
    if (microsoft) session.adminText("settingsConnections.microsoftCapability.${id}.${part}")
    else session.adminText("settingsConnections.googleCapability.${id}.${part}")

private fun adminCapabilityDetail(
    session: AdminSession, microsoft: Boolean, capability: JSONObject, approved: Boolean,
): String {
    val granted = capability.optBoolean("granted")
    val blocked = capability.optBoolean("blocked")
    val words = buildList {
        add(
            when (capability.text("risk")) {
                "write" -> session.adminText("settingsConnections.permissions.write")
                "send" -> session.adminText("settingsConnections.permissions.send")
                else -> session.adminText("settingsConnections.permissions.read")
            })
        if (granted && !blocked) add(session.adminText("settingsConnections.permissions.granted"))
        if (blocked) add(session.adminText("settingsConnections.permissions.blockedHere"))
        if (capability.optBoolean("declined")) {
            add(
                if (microsoft) session.adminText("settingsConnections.microsoftPage.declined")
                else session.adminText("settingsConnections.permissions.declined"))
        }
        if (!approved) add(session.adminText("settingsConnections.permissions.notAvailable"))
    }
    return buildList {
        add(words.joinToString(" · "))
        add(adminCapabilityWord(session, microsoft, capability.id, "description"))
        if (!approved) add(session.adminText("settingsConnections.permissions.notEnabled"))
        if (capability.optBoolean("adminConsent") && !granted) {
            add(session.adminText("settingsConnections.microsoftPage.adminApproval"))
        }
    }.joinToString("\n")
}
