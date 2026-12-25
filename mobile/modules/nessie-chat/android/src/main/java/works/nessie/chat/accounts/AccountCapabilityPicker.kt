package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

/** The one first-connection permission picker for Google and Microsoft: a switch per capability,
 *  Grant all, and Grant selected permissions, both starting the provider's own consent in the system
 *  browser. A permission the operator has not approved for this installation is shown but never
 *  requested. Mirrors the web's CapabilityPicker and ClientsCapabilityPicker.swift. */
@Composable
internal fun AccountCapabilityPicker(
    session: PageSession,
    provider: String,
    connectionId: String? = null,
    loginHint: String? = null,
    preselected: List<String>? = null,
    actions: PageActions,
    onFinished: () -> Unit,
    onClose: () -> Unit,
) {
    fun t(key: String, vararg values: Pair<String, Any?>) = session.copy.text("Connections", key, *values)
    val host = LocalClientsAccountAuthorization.current
    val serviceName = if (provider == "google") "Google" else "Microsoft"
    val capabilities = remember(provider) { AccountConnections.catalog(provider) }
    val offeredIds = remember(provider) { AccountConnections.selfGrantable(provider).map { it.id } }
    var selected by remember(provider) {
        mutableStateOf((preselected?.filter { it in offeredIds } ?: offeredIds).toSet())
    }
    val providers = readPage("connection-providers", actions.version) { session.get("/api/v1/comms/providers") }
    val entry = providers.value?.rows("providers")?.firstOrNull { it.text("provider") == provider }
    val available = entry?.optBoolean("available") == true
    val approved: (String) -> Boolean = { id ->
        val list = entry?.optJSONArray("approvedCapabilities")
        list == null || (0 until list.length()).any { list.getString(it) == id }
    }
    val grantable = capabilities.filter { approved(it.id) }
    val grantAll = AccountConnections.selfGrantable(provider).map { it.id }.filter { approved(it) }
    val grantSelected = selected.filter { approved(it) }.sorted()

    fun start(ids: List<String>) {
        if (ids.isEmpty() || host == null || actions.busy != null) return
        actions.submit("consent", t("integrations.connectFailed", "service" to serviceName)) {
            val state = UUID.randomUUID().toString()
            val body = JSONObject().put("capabilities", JSONArray(ids)).put("nativeReturn",
                JSONObject().put("app", host.app).put("transport", "session").put("state", state))
            if (connectionId != null) body.put("connectionId", connectionId)
            if (!loginHint.isNullOrBlank() && loginHint.contains("@")) body.put("loginHint", loginHint)
            val result = session.post("/api/v1/comms/connections/$provider/start", body)
            val uri = Uri.parse(result.text("authorizeUrl"))
            check(uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.userInfo == null)
            val callback = Uri.parse(host.authenticate(uri.toString(), state) ?: return@submit)
            check(AccountConnections.callbackValid(callback, host.scheme, provider, state))
            if (session.active()) onFinished()
        }
    }

    NessieSheet(title = t("permissions.title"), isPresented = true, onClose = {
        if (actions.busy == null) onClose()
    }) {
        if (providers.failed) NessieErrorState(t("page.accountListError"), onRetry = actions::refresh)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (providers.value != null && !available) {
            PageNote(t("integrations.notConfigured", "service" to serviceName))
        }
        if (available) {
            capabilities.forEach { capability ->
                NessieSwitchRow(
                    session.copy.text("Connections", "${capability.group}.${capability.id}.label"),
                    selected.contains(capability.id), { on ->
                        selected = if (on) selected + capability.id else selected - capability.id
                    }, isBusy = actions.busy != null,
                    lockedReason = if (approved(capability.id)) null else t("permissions.notEnabled"),
                    mark = if (provider == "google") googleCapabilityMark(capability.id) else null)
                NessiePageMargin {
                    NessieText(session.copy.text("Connections", "${capability.group}.${capability.id}.description"),
                        role = NessieTextRole.Caption)
                }
            }
            if (provider == "microsoft") {
                NessiePageMargin { NessieText(t("microsoftPage.adminApprovalNote"), role = NessieTextRole.Caption) }
            }
        }
        NessieButtonRow {
            NessieButton(
                t(if (provider == "google") "googlePage.grantAll" else "microsoftPage.grantAll"),
                enabled = actions.busy == null && grantAll.isNotEmpty() && available,
                onClick = { start(grantAll) })
            NessieButton(t("googlePage.grantSelected"),
                variant = NessieButtonVariant.Secondary,
                enabled = actions.busy == null && grantSelected.isNotEmpty() && available,
                onClick = { start(grantSelected) })
        }
    }
}
