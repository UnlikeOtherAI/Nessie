package works.nessie.session

import okhttp3.Call
import okhttp3.CookieJar
import okhttp3.EventListener
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/** A credential is sent only over HTTPS, or to this machine while developing. */
internal class SessionOrigins(apiOrigin: String, adminOrigin: String) {
    val api: HttpUrl = origin(apiOrigin)
    val admin: String = origin(adminOrigin).toString().removeSuffix("/")

    /** Names the origin in the credential store. */
    val key: String = api.toString().removeSuffix("/")

    override fun equals(other: Any?) = other is SessionOrigins && other.api == api && other.admin == admin
    override fun hashCode() = 31 * api.hashCode() + admin.hashCode()

    private companion object {
        fun origin(text: String): HttpUrl {
            val url = text.toHttpUrlOrNull()?.takeIf {
                it.encodedPath == "/" && it.query == null && it.fragment == null
                    && it.username.isEmpty() && it.password.isEmpty()
                    && (it.isHttps || it.host in setOf("localhost", "127.0.0.1"))
            }
            return url ?: throw SessionFailure("INVALID_ORIGIN")
        }
    }
}

/** One call to the authentication API. The transport adds nothing to it. */
internal class SessionCall(
    private val method: String, private val path: String, private val body: JSONObject? = null,
    private val bearer: String? = null,
) {
    fun request(origins: SessionOrigins, slot: AccountSlot?, cookies: Map<AccountSlot, String>): Request {
        val url = origins.api.newBuilder().encodedPath(path).build()
        val builder = Request.Builder().url(url).header("Accept", "application/json")
            .header("Origin", origins.admin).header("x-nessie-session-client", "native-android")
        if (bearer != null) builder.header("Authorization", "Bearer $bearer")
        if (slot?.name != null) builder.header("x-nessie-account-slot", slot.name)
        if (cookies.isNotEmpty()) {
            val pairs = cookies.map { (slot, value) -> "${slot.cookie}=$value" }
            builder.header("Cookie", pairs.sorted().joinToString("; "))
        }
        return builder.method(method, body?.toString()?.toRequestBody(json)).build()
    }

    private companion object {
        val json = "application/json".toMediaType()
    }
}

/** What the server did to one refresh cookie. */
internal sealed interface CredentialChange {
    class Replaced(val credential: String) : CredentialChange
    data object Cleared : CredentialChange

    companion object {
        /** The last word on this cookie: a rotation can be followed by its own removal. */
        fun of(slot: AccountSlot, headers: List<String>): CredentialChange? {
            var change: CredentialChange? = null
            for (header in headers) {
                val parts = header.split(';').map(String::trim)
                if (!parts.first().startsWith(slot.cookie + "=")) continue
                val value = parts.first().substring(slot.cookie.length + 1)
                val expired = parts.drop(1).any {
                    it.substringBefore('=').equals("max-age", ignoreCase = true)
                        && (it.substringAfter('=').trim().toLongOrNull() ?: 1) <= 0
                }
                if (value.isEmpty() || expired) change = Cleared
                else if (value.all { it in '!'..'~' && it !in "\",\\" }) change = Replaced(value)
            }
            return change
        }
    }
}

/** When [sent] is false the server never saw the call. Otherwise it may have acted on it. */
internal class TransportFailure(val sent: Boolean, cause: Throwable? = null) :
    IOException(if (sent) "The answer was lost" else "The server was not reached", cause)

internal class TransportReply(
    val status: Int, val body: String, val setCookie: List<String> = emptyList(), val retryAfter: String? = null,
)

internal fun interface SessionTransport {
    /** Blocks. Throws only [TransportFailure]. */
    fun send(request: Request): TransportReply
}

/** Holds no cookies and no cache, follows no redirect and repeats nothing by itself. */
internal class OkHttpSessionTransport : SessionTransport {
    private val client by lazy {
        OkHttpClient.Builder().cookieJar(CookieJar.NO_COOKIES).cache(null)
            .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .connectTimeout(IDLE_SECONDS, TimeUnit.SECONDS).writeTimeout(IDLE_SECONDS, TimeUnit.SECONDS)
            .readTimeout(IDLE_SECONDS, TimeUnit.SECONDS).build()
    }

    override fun send(request: Request): TransportReply {
        var sent = false
        val listener = object : EventListener() {
            override fun requestHeadersStart(call: Call) { sent = true }
        }
        try {
            return client.newBuilder().eventListener(listener).build().newCall(request).execute().use { response ->
                TransportReply(response.code, response.body?.string().orEmpty(),
                    response.headers("Set-Cookie"), response.header("Retry-After"))
            }
        } catch (error: IOException) {
            throw TransportFailure(sent, error)
        }
    }

    private companion object {
        /**
         * Idle time. The server can wait half a minute for the identity provider to start; a repeat of the
         * same call then receives the same answer, well inside the server's sixty-second replay window.
         */
        const val IDLE_SECONDS = 25L
    }
}

/** One answer of the authentication API, or none. */
internal class SessionAnswer private constructor(
    val status: Int?, private val body: String, val change: CredentialChange?, val retryAfter: Int?,
    private val lost: Boolean,
) {
    private val succeeded = status in 200..299
    val payload: SessionPayload? by lazy { if (succeeded) SessionPayload.read(body) else null }
    val code: String? = if (succeeded) null else parse(body)?.optJSONObject("error")?.string("code")

    /** The server may have acted, and this answer does not say what became of the credential. */
    val uncertain get() = if (status == null) lost else change == null && status in setOf(500, 502, 504)

    companion object {
        /** The server wants a new proof in the system browser. */
        val proofCodes = setOf("SSO_TEAM_REAUTH_REQUIRED", "UOA_SESSION_REQUIRED", "INTERACTION_REQUIRED")

        fun of(reply: TransportReply, slot: AccountSlot) = SessionAnswer(
            reply.status, reply.body, CredentialChange.of(slot, reply.setCookie),
            reply.retryAfter?.trim()?.toIntOrNull()?.coerceAtLeast(1), lost = false)

        fun missing(lost: Boolean) = SessionAnswer(null, "", null, null, lost)
    }
}
