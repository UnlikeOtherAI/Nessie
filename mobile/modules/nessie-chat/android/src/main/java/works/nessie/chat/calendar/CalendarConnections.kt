package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun CalendarConnections(
    session: PageSession, accounts: List<JSONObject>, actions: PageActions, focus: (String) -> Unit,
) {
    fun t(key: String) = session.copy.text("ClientsCalendar", key)
    val family = LocalContext.current.packageName == "works.nessie.family"
    val providers = readPage("calendar-providers", actions.version) { session.get("/api/v1/comms/providers") }
    val offered = providers.value?.rows("providers").orEmpty().filter {
        it.optBoolean("available") && it.text("provider") in setOf("google", "microsoft")
    }

    fun connect(provider: String, account: String?) {
        if (provider !in setOf("google", "microsoft")) return
        actions.submit("calendar-consent", t("saveFailed")) {
            val state = UUID.randomUUID().toString()
            val native = JSONObject().put("app", if (family) "family" else "nessie")
                .put("transport", "session").put("state", state)
            val body = JSONObject().put("capabilities", JSONArray(listOf("calendar.read"))).put("nativeReturn", native)
            if (!account.isNullOrBlank()) body.put("connectionId", account)
            val result = session.post("/api/v1/comms/connections/$provider/start", body)
            val url = result.text("authorizeUrl")
            val uri = Uri.parse(url)
            check(uri.scheme == "https" && !uri.host.isNullOrBlank())
            session.emit("calendar-consent", JSONObject().put("authorizeUrl", url).put("state", state)
                .put("provider", provider).put("callbackUrl", if (family) "nessie-family://consent/callback"
                    else "nessie://consent/callback").toString())
        }
    }

    NessieSection(title = t("yours.title")) {
        if (providers.failed) NessieErrorState(t("tryAgain"), onRetry = actions::refresh)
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
            offered.forEach { entry ->
                val provider = entry.text("provider")
                PageButton(t(if (provider == "google") "yours.connectGoogle" else "yours.connectMicrosoft"),
                    actions.busy == null) { connect(provider, null) }
            }
        }
    }
}
