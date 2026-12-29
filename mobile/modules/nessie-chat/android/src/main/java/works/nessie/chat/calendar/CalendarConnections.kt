package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

internal fun offeredCalendarProviders(providers: JSONObject?): List<String> =
    providers?.rows("providers").orEmpty().filter {
        it.optBoolean("available") && it.text("provider") in setOf("google", "microsoft") &&
            AppsConsent.approved(it, "calendar.read")
    }.map { it.text("provider") }

@Composable
internal fun CalendarConnections(
    session: PageSession, accounts: List<JSONObject>, actions: PageActions, focus: (String) -> Unit,
) {
    fun t(key: String) = session.copy.text("ClientsCalendar", key)
    val authorization = LocalClientsAccountAuthorization.current
    val providers = readPage("calendar-providers", actions.version) { session.get("/api/v1/comms/providers") }
    val offered = offeredCalendarProviders(providers.value)

    fun connect(provider: String, account: String?) {
        if (provider !in setOf("google", "microsoft")) return
        actions.submit("calendar-consent", t("saveFailed")) {
            val state = UUID.randomUUID().toString()
            val host = checkNotNull(authorization)
            val native = JSONObject().put("app", host.app)
                .put("transport", "session").put("state", state)
            val body = JSONObject().put("capabilities", JSONArray(listOf("calendar.read"))).put("nativeReturn", native)
            if (!account.isNullOrBlank()) body.put("connectionId", account)
            val result = session.post("/api/v1/comms/connections/$provider/start", body)
            val url = result.text("authorizeUrl")
            val uri = Uri.parse(url)
            check(uri.scheme == "https" && !uri.host.isNullOrBlank())
            val callback = Uri.parse(host.authenticate(url, state) ?: return@submit)
            check(callback.scheme == host.scheme && callback.host == "consent" && callback.path == "/callback" &&
                callback.userInfo == null && callback.port == -1 && callback.fragment == null &&
                callback.getQueryParameters("state") == listOf(state) &&
                callback.getQueryParameters("connected") == listOf(provider) && "error" !in callback.queryParameterNames)
            if (session.active()) actions.refresh()
        }
    }

    NessieSection(title = t("yours.title")) {
        if (providers.failed) NessieErrorState(session.copy("Something went wrong"), onRetry = actions::refresh)
        accounts.forEach { account ->
            val label = account.text("account")
            if (label.isNotEmpty()) NessieListRow(label, onClick = { focus(account.id) })
            val state = account.text("state")
            val key = when (state) {
                "needs_permission" -> "yours.needsPermission"
                "needs_reauthorization" -> "yours.needsReconnect"
                "unavailable" -> "yours.unavailable"
                else -> ""
            }
            if (key.isNotEmpty()) PageNote(session.copy.text("ClientsCalendar", key, "account" to label))
            if (state in setOf("needs_permission", "needs_reauthorization")) {
                PageButton(t(if (state == "needs_permission") "yours.allowCalendar" else "yours.reconnect"),
                    actions.busy == null) { connect(account.text("provider"), account.id) }
            }
        }
        if (accounts.isEmpty() && providers.value != null) {
            PageNote(t(if (offered.isEmpty()) "yours.noProvider" else "yours.notConnected"))
            offered.forEach { provider ->
                PageButton(t(if (provider == "google") "yours.connectGoogle" else "yours.connectMicrosoft"),
                    actions.busy == null) { connect(provider, null) }
            }
        }
    }
}
