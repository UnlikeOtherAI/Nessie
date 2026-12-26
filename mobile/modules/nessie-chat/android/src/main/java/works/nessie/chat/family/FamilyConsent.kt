package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal val FAMILY_PROVIDERS = listOf("google", "microsoft")

/** Mail and the calendar together, in one consent: what the family needs from an account. */
private val familyWholeAsk = mapOf(
    "google" to listOf("gmail.read", "meet.create", "calendar.read", "calendar.write"),
    "microsoft" to listOf("mail.read", "calendar.read", "calendar.write"),
)

/** The same without what this installation has not had approved. */
internal fun familyWholeAsk(provider: JSONObject): List<String> {
    val wanted = familyWholeAsk[provider.text("provider")].orEmpty()
    if (provider.optJSONArray("approvedCapabilities") == null) return wanted
    val approved = provider.strings("approvedCapabilities")
    return wanted.filter { it in approved }
}

/**
 * Connects a Google or Microsoft account through the system browser, which comes back to this app.
 * Only the answer carrying the state this app started with is accepted. True once connected, false
 * when the person closed the browser; a refusal or a wrong answer throws. [capabilities] narrows what is
 * asked for; without it the server asks for its usual set.
 */
internal suspend fun PageSession.familyConsent(
    host: ClientsAccountAuthorization, provider: String, connectionId: String?, capabilities: List<String>?,
): Boolean {
    require(provider in FAMILY_PROVIDERS)
    val state = UUID.randomUUID().toString()
    val native = JSONObject().put("app", host.app).put("transport", "session").put("state", state)
    val body = JSONObject().put("nativeReturn", native)
    capabilities?.let { body.put("capabilities", JSONArray(it)) }
    if (!connectionId.isNullOrBlank()) body.put("connectionId", connectionId)
    val url = post("/api/v1/comms/connections/$provider/start", body).text("authorizeUrl")
    val authorize = Uri.parse(url)
    check(authorize.scheme == "https" && !authorize.host.isNullOrBlank())
    val callback = Uri.parse(host.authenticate(url, state) ?: return false)
    check(callback.scheme == host.scheme && callback.host == "consent" && callback.path == "/callback" &&
        callback.userInfo == null && callback.port == -1 && callback.fragment == null &&
        callback.getQueryParameters("state") == listOf(state) &&
        callback.getQueryParameters("connected") == listOf(provider) && "error" !in callback.queryParameterNames)
    return active()
}
