package works.nessie.chat

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal val FAMILY_PROVIDERS = setOf("google", "microsoft")

/** The providers this installation offers. */
internal suspend fun PageSession.familyOfferedProviders(): List<String> =
    projObj("/api/v1/comms/providers").rows("providers")
        .filter { it.optBoolean("available") && it.text("provider") in FAMILY_PROVIDERS }
        .map { it.text("provider") }

/**
 * Connects a Google or Microsoft account through the system browser, which comes back to this app.
 * Only the answer carrying the state this app started with is accepted. True once connected, false
 * when the person closed the browser; a refusal or a wrong answer throws.
 */
internal suspend fun PageSession.familyConsent(
    host: ClientsAccountAuthorization, provider: String, connectionId: String?, calendarOnly: Boolean,
): Boolean {
    require(provider in FAMILY_PROVIDERS)
    val state = UUID.randomUUID().toString()
    val native = JSONObject().put("app", host.app).put("transport", "session").put("state", state)
    val body = JSONObject().put("nativeReturn", native)
    if (calendarOnly) body.put("capabilities", JSONArray(listOf("calendar.read")))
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
