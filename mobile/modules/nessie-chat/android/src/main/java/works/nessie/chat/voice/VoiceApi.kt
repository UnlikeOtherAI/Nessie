package works.nessie.chat

import android.content.Context
import android.os.Build
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

private const val VOICE = "/api/v1/messaging/voice/"

/** The route grant enrols the installation. Only the voice credential outlives the page. */
internal suspend fun PageSession.provisionCall(context: Context, agent: String, thread: String): VoiceApi {
    val settings = PersonStore.preferences(context, PersonPreferences.VoiceInstallations)
    val key = route.preferenceKey("voice")
    suspend fun enrol(): String {
        val id = post(VOICE + "installations", JSONObject().put("platform", "android")
            .put("label", Build.MODEL.take(120))).getString("id")
        settings.edit().putString(key, id).apply()
        return id
    }
    suspend fun provision(id: String) = post(VOICE + "device-token", JSONObject().put("installationId", id))
    val installation = settings.getString(key, null) ?: enrol()
    val credential = try { provision(installation) }
    catch (failure: PageFailure) {
        if (failure.code != "HTTP_404" && failure.detail?.text("code") !in
            setOf("VOICE_INSTALLATION_NOT_FOUND", "VOICE_INSTALLATION_REVOKED")) throw failure
        settings.edit().remove(key).apply()
        provision(enrol())
    }
    return VoiceApi(route.origin, credential, agent, thread, route.user)
}

internal class VoiceApi(
    origin: String, credential: JSONObject, private val agent: String, private val thread: String,
    /** Whose call it is, or empty for one the hosted screens started without saying it. */
    val user: String = "",
) {
    private val base = origin.toHttpUrl()
    private val mutex = Mutex()
    private var current = credential
    val installation: String = credential.getString("installationId")
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).callTimeout(25, TimeUnit.SECONDS).build()

    init {
        require(base.isHttps && base.encodedPath == "/" && base.username.isEmpty() && base.password.isEmpty())
        require(installation.isNotBlank() && credential.text("token").isNotBlank())
    }

    /**
     * The server picks the provider from the agent's voice. [offer] is this phone's WebRTC offer, which only an
     * OpenAI call uses; neither it nor the answer goes into a log.
     */
    suspend fun start(offer: String?): JSONObject {
        val body = JSONObject().put("supportsFish", true).put("installationId", installation)
        if (offer != null) body.put("sdp", offer)
        if (agent.isNotBlank() && thread.isNotBlank()) body.put("agentId", agent).put("threadId", thread)
        return request("sessions", body)
    }

    suspend fun session(id: String, endpoint: String, body: JSONObject? = JSONObject(), key: String? = null) =
        request("sessions/${segment(id)}/$endpoint", body, key)

    /** Reads out what the agent wrote back to [message]; polled, because a restricted run has no live stream. */
    suspend fun awaitReply(id: String, message: String, speak: suspend (String) -> Unit) {
        repeat(100) {
            delay(3000)
            try {
                val replies = session(id, "replies?after=${segment(message)}", null).rows("replies")
                for (reply in replies) if (reply.text("text").isNotEmpty()) speak(reply.getString("text"))
                if (replies.isNotEmpty()) return
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { /* Retry the entitled read while the call remains live. */ }
        }
    }

    /** The call's control socket. The credential goes in the header, never in the address. */
    suspend fun streamRequest(id: String): Request {
        val url = requireNotNull(base.resolve(VOICE + "sessions/${segment(id)}/stream"))
        require(url.host == base.host && url.encodedPath.startsWith(VOICE))
        return Request.Builder().url(url).header("Authorization", "Bearer ${token()}").build()
    }

    private suspend fun token(stale: String? = null) = mutex.withLock {
        val refresh = parseTime(current.getString("refreshAfter")) ?: error("Missing refresh time")
        val old = current.getString("token")
        if (old == stale || refresh.time <= System.currentTimeMillis()) {
            val renewed = exchange(old, "device-token/refresh", JSONObject(), null)
            require(renewed.text("installationId") == installation && renewed.text("token").isNotEmpty())
            current = renewed
        }
        current.getString("token")
    }

    private suspend fun request(path: String, body: JSONObject?, key: String? = null): JSONObject {
        val granted = token()
        return try { exchange(granted, path, body, key) }
        catch (failure: PageFailure) {
            if (failure.code != "HTTP_401") throw failure
            exchange(token(granted), path, body, key)
        }
    }

    private suspend fun exchange(token: String, path: String, body: JSONObject?, key: String?) = withContext(Dispatchers.IO) {
        val url = requireNotNull(base.resolve(VOICE + path))
        require(url.host == base.host && url.encodedPath.startsWith(VOICE))
        val request = Request.Builder().url(url).header("Authorization", "Bearer $token")
        if (key != null) request.header("Idempotency-Key", key)
        if (body != null) request.post(body.toString().toRequestBody("application/json".toMediaType()))
        client.newCall(request.build()).execute().use { result ->
            if (!result.isSuccessful) {
                val detail = runCatching { JSONObject(result.peekBody(65536).string()).optJSONObject("error") }.getOrNull()
                throw PageFailure("HTTP_${result.code}", detail)
            }
            val text = result.body?.string().orEmpty()
            if (text.isBlank()) JSONObject() else JSONObject(text).obj("data")
        }
    }
}
