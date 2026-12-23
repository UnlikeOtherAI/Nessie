package works.nessie.chat

import android.net.Uri
import android.util.Base64
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Date
import java.util.concurrent.TimeUnit

/**
 * What a sign-in or a renewal returns: the access token, who it is for, and the next renewal
 * credential. The server rotates that credential on every use, so the newest one is the only one
 * that still works.
 */
internal class FamilyGrant(
    val token: String,
    val account: JSONObject,
    /** Null when the answer carried none; the stored one stays. */
    val credential: String?,
) {
    /** When the access token stops working, read from the token itself. */
    val expiry: Date? get() = expiryOf(token)

    companion object {
        fun expiryOf(token: String): Date? {
            val parts = token.split(".")
            if (parts.size != 3) return null
            return runCatching {
                val claims = JSONObject(String(Base64.decode(parts[1], Base64.URL_SAFE or Base64.NO_PADDING), Charsets.UTF_8))
                (claims.opt("exp") as? Number)?.let { Date(it.toLong() * 1000) }
            }.getOrNull()
        }
    }
}

internal sealed class FamilyAuthFailure : Exception() {
    /** The stored sign-in is over; the person signs in again. */
    object SignedOut : FamilyAuthFailure()

    /** The server said no, with its own code (`SERVICE_ACCESS_DENIED`, `UOA_IDENTITY_CONFLICT`…). */
    class Refused(val code: String) : FamilyAuthFailure()

    /** Asked to wait this many seconds before asking again. */
    class Busy(val seconds: Int) : FamilyAuthFailure()

    /** No answer, or one that says to try again. */
    object Unreachable : FamilyAuthFailure()

    /** The person came back without signing in. */
    object Cancelled : FamilyAuthFailure()

    /** The provider wants the person there before it moves the sign-in into this family. */
    class WantsFamily(val team: String) : FamilyAuthFailure()
}

/** One sign-in attempt: the secret this app keeps and the two values the sign-in page carries. */
internal class FamilySignInAttempt(
    val verifier: String = FamilyAuthClient.random(),
    val state: String = FamilyAuthClient.random(),
    /** The provider the page belongs to (`providerId` of `GET /api/auth/providers`). */
    var provider: String = "",
    /** The family the page was asked for, when it was asked for one. */
    val team: String = "",
) {
    /** The S256 challenge of `verifier`, as the provider checks it. */
    val challenge: String
        get() = Base64.encodeToString(
            MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.UTF_8)),
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

    /** Kept while the browser is open, so the app can finish the sign-in if Android restarts it. */
    fun wire(): String = JSONObject().put("verifier", verifier).put("state", state).put("provider", provider)
        .put("team", team).toString()

    companion object {
        fun of(wire: String?): FamilySignInAttempt? = runCatching {
            val data = JSONObject(wire ?: return null)
            FamilySignInAttempt(data.getString("verifier"), data.getString("state"), data.getString("provider"),
                data.optString("team"))
        }.getOrNull()?.takeIf { it.verifier.length == 64 && it.state.length == 64 && it.provider.isNotEmpty() }
    }
}

/**
 * Nessie's sign-in routes, called by the app itself (`api/src/routes/auth-login.ts`). The app holds
 * the renewal credential the browser would keep in a cookie, and sends it the same way.
 */
internal class FamilyAuthClient(val endpoint: HttpUrl) {
    private val http = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .callTimeout(30, TimeUnit.SECONDS).build()

    /** The page the person signs in on. `team` asks the provider for one family in particular. */
    suspend fun signInPage(attempt: FamilySignInAttempt, team: String? = null): Uri {
        val providers = send("/api/auth/providers").second as? JSONArray ?: JSONArray()
        val provider = providers.rows().firstOrNull { it.text("type") == "uoa" && it.optBoolean("enabled") }
            ?.text("providerId").orEmpty()
        if (provider.isEmpty()) throw FamilyAuthFailure.Refused("PROVIDER_NOT_FOUND")
        attempt.provider = provider
        val path = Uri.Builder().encodedPath("/api/auth/providers/${segment(provider)}/authorize")
            .appendQueryParameter("codeChallenge", attempt.challenge)
            .appendQueryParameter("redirectUri", REDIRECT)
            .appendQueryParameter("state", attempt.state)
            .apply { if (!team.isNullOrEmpty()) appendQueryParameter("teamHint", team) }.build().toString()
        val page = Uri.parse((send(path).second as? JSONObject)?.text("authorizeUrl").orEmpty())
        if (page.scheme != "https" && page.host != endpoint.host) throw FamilyAuthFailure.Unreachable
        if (page.scheme != "https" && page.scheme != "http") throw FamilyAuthFailure.Unreachable
        return page
    }

    suspend fun exchange(code: String, attempt: FamilySignInAttempt): FamilyGrant = grant(
        "/api/auth/session",
        JSONObject().put("providerId", attempt.provider).put("code", code).put("codeVerifier", attempt.verifier)
            .put("redirectUri", REDIRECT))

    suspend fun renew(credential: String): FamilyGrant = try {
        grant("/api/auth/refresh", JSONObject(), credential = credential)
    } catch (refused: FamilyAuthFailure.Refused) {
        // A spent, revoked or expired credential never works again, and the provider may want the
        // person there (`api/src/routes/auth-refresh.ts`). Any other no is asked again later.
        throw if (refused.code in OVER) FamilyAuthFailure.SignedOut else FamilyAuthFailure.Unreachable
    }

    /** Moves the sign-in to another of the person's families. */
    suspend fun choose(organization: String, team: String, token: String, credential: String): FamilyGrant = grant(
        "/api/auth/uoa/team", JSONObject().put("organizationId", organization).put("teamId", team), token, credential)

    /** Makes the person a family of their own. `key` is the same for every retry of one attempt. */
    suspend fun createFamily(name: String, key: String, token: String): Pair<String, String> {
        val made = send(
            "/api/v1/identity/teams/organizations", "POST",
            JSONObject().put("name", name).put("idempotencyKey", key).put("interface", "family"), token,
        ).second as? JSONObject ?: JSONObject()
        return made.text("externalOrgId") to made.text("externalTeamId")
    }

    suspend fun signOut(token: String, credential: String?) {
        try {
            send("/api/auth/session", "DELETE", token = token, credential = credential)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Signed out here whatever the server heard.
        }
    }

    private suspend fun grant(
        path: String, body: JSONObject, token: String? = null, credential: String? = null,
    ): FamilyGrant {
        val (next, data) = send(path, "POST", body, token, credential)
        val fields = data as? JSONObject ?: JSONObject()
        if (fields.text("token").isEmpty()) throw FamilyAuthFailure.Unreachable
        return FamilyGrant(fields.text("token"), fields.obj("me"), next)
    }

    /** The renewal credential the answer set, when it set one, and the answer's `data`. */
    private suspend fun send(
        path: String, method: String = "GET", body: JSONObject? = null, token: String? = null,
        credential: String? = null,
    ): Pair<String?, Any?> = withContext(Dispatchers.IO) {
        val url = endpoint.resolve(path)?.takeIf { it.host == endpoint.host } ?: throw FamilyAuthFailure.Unreachable
        val request = Request.Builder().url(url)
            .header("x-nessie-session-client", "native-android").header("Accept", "application/json")
        if (token != null) request.header("Authorization", "Bearer $token")
        if (credential != null) request.header("Cookie", "$COOKIE=$credential")
        val payload = body?.toString()?.toRequestBody(JSON)
        request.method(method, payload ?: if (method == "GET") null else ByteArray(0).toRequestBody(null))
        val response = try {
            http.newCall(request.build()).execute()
        } catch (_: IOException) {
            throw FamilyAuthFailure.Unreachable
        }
        response.use { answer ->
            val parsed = runCatching { JSONObject(answer.body?.string().orEmpty()) }.getOrNull() ?: JSONObject()
            when (answer.code) {
                in 200..299 -> {
                    val next = answer.headers("Set-Cookie").firstNotNullOfOrNull { SET.find(it)?.groupValues?.get(1) }
                    next to parsed.opt("data")
                }
                429 -> throw FamilyAuthFailure.Busy(answer.header("Retry-After")?.toIntOrNull() ?: 30)
                400, 401, 403, 404, 409, 422 -> {
                    val code = parsed.obj("error").text("code")
                    throw FamilyAuthFailure.Refused(
                        code.ifEmpty { if (answer.code == 401) "UNAUTHORIZED" else "REFUSED" })
                }
                else -> throw FamilyAuthFailure.Unreachable
            }
        }
    }

    companion object {
        const val REDIRECT = "nessie-family://auth/callback"
        const val SCHEME = "nessie-family"
        private const val COOKIE = "nessie_refresh"
        private val SET = Regex("""(?:^|[,; ])$COOKIE=([A-Za-z0-9_-]{16,})""")
        private val JSON = "application/json".toMediaType()
        private val OVER = setOf("REFRESH_INVALID", "REFRESH_REAUTH_REQUIRED", "NO_REFRESH_TOKEN", "USER_NOT_FOUND",
            "INTERACTION_REQUIRED", "UNAUTHORIZED")

        /** 32 random bytes as 64 lowercase hex characters. */
        fun random(): String = ByteArray(32).also(SecureRandom()::nextBytes).joinToString("") { "%02x".format(it) }

        /** Whether an address the system handed the app is the sign-in page coming back. */
        fun isCallback(uri: Uri): Boolean = uri.scheme == SCHEME && uri.host == "auth" && uri.path == "/callback"

        /**
         * The code the sign-in page handed back. A state this attempt did not make is someone
         * else's answer and is refused.
         */
        fun code(callback: Uri, attempt: FamilySignInAttempt): String {
            fun value(name: String) = callback.getQueryParameter(name).orEmpty()
            if (value("state") != attempt.state) throw FamilyAuthFailure.Refused("STATE_MISMATCH")
            if (value("error") == "access_denied") throw FamilyAuthFailure.Cancelled
            if (value("error").isNotEmpty() || value("code").isEmpty()) {
                throw FamilyAuthFailure.Refused(value("error").ifEmpty { "NO_CODE" })
            }
            return value("code")
        }
    }
}
