package works.nessie.chat

import android.net.Uri
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/**
 * Runs a provider's sign-in in the system browser and answers once it came back to this app. False when
 * the person closed it. The return link carries no code or token, only that the connection was made.
 */
internal suspend fun adminAuthorizeConsent(
    session: AdminSession, host: ClientsAccountAuthorization, provider: String, capabilities: List<String>,
    connectionId: String? = null, loginHint: String? = null, transferId: String? = null,
): Boolean {
    val state = UUID.randomUUID().toString()
    val returning = JSONObject().put("app", host.app).put("transport", "session").put("state", state)
    val body = JSONObject().put("nativeReturn", returning)
    if (capabilities.isNotEmpty()) body.put("capabilities", JSONArray(capabilities))
    if (connectionId != null) body.put("connectionId", connectionId)
    if (!loginHint.isNullOrBlank() && loginHint.contains("@")) body.put("loginHint", loginHint)
    if (transferId != null) body.put("mailboxTransferId", transferId)
    val result = session.post("/api/v1/comms/connections/$provider/start", body)
    val uri = Uri.parse(result.text("authorizeUrl"))
    check(session.page.active() && uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.userInfo == null)
    val callback = Uri.parse(host.authenticate(uri.toString(), state) ?: return false)
    check(AccountConnections.callbackValid(callback, host.scheme, provider, state))
    return session.page.active()
}
