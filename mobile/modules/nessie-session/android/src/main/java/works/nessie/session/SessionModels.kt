package works.nessie.session

import org.json.JSONException
import org.json.JSONObject
import java.security.SecureRandom

/** Which refresh cookie a sign-in lives in. No name is the original `nessie_refresh` cookie. */
internal class AccountSlot private constructor(val name: String?) {
    /** The name this slot is stored under, and how JavaScript names it. */
    val key get() = name ?: ORIGINAL_KEY
    val cookie get() = if (name == null) "nessie_refresh" else "nessie_refresh_$name"

    override fun equals(other: Any?) = other is AccountSlot && other.name == name
    override fun hashCode() = name.hashCode()
    override fun toString() = key

    companion object {
        private const val ORIGINAL_KEY = "original"
        private val shape = Regex("[0-9a-f]{16}")
        private val random = SecureRandom()
        val original = AccountSlot(null)

        /** The server accepts exactly sixteen lowercase hex digits. */
        fun named(name: String): AccountSlot? = if (shape.matches(name)) AccountSlot(name) else null
        fun fromKey(key: String): AccountSlot? = if (key == ORIGINAL_KEY) original else named(key)
        fun minted(): AccountSlot {
            val bytes = ByteArray(8).also(random::nextBytes)
            return AccountSlot(bytes.joinToString("") { "%02x".format(it) })
        }
    }
}

internal data class TeamTarget(val organizationId: String, val teamId: String)

/** A new generation starts when any of these changes. */
internal data class SessionScope(val user: String, val organization: String, val team: String)

/** Not a data class: its text form would carry the bearer. */
internal class SignedInSession(
    val slot: AccountSlot,
    val token: String,
    /** The server's `me` object, as JSON. */
    val me: String,
    val scope: SessionScope,
    /** The identity provider's team, when the server names exactly one as active. */
    val team: TeamTarget?,
    val generation: String,
    val firstSignIn: Boolean?,
)

/** `SessionOutcome` in mobile/src/core/contract.ts. */
internal sealed interface SessionOutcome {
    class SignedIn(val session: SignedInSession) : SessionOutcome
    data class SignedOut(val code: String?) : SessionOutcome
    data class Reauthorise(val code: String, val target: TeamTarget?) : SessionOutcome
    data class Refused(val code: String) : SessionOutcome
    data class Unavailable(val status: Int?, val retryAfter: Int?) : SessionOutcome

    /** Everything but a passing failure changes what the app shows. */
    val settles get() = this !is Unavailable

    fun json(): String = when (this) {
        is SignedIn -> JSONObject().put("kind", "signed-in").put("session", JSONObject()
            .put("slot", session.slot.name ?: JSONObject.NULL).put("token", session.token)
            .put("me", JSONObject(session.me)).put("generation", session.generation)
            .apply { if (session.firstSignIn != null) put("firstSignIn", session.firstSignIn) })
        is SignedOut -> JSONObject().put("kind", "signed-out").apply { if (code != null) put("code", code) }
        is Reauthorise -> JSONObject().put("kind", "reauthorise").put("code", code).apply {
            if (target != null) put("organizationId", target.organizationId).put("teamId", target.teamId)
        }
        is Refused -> JSONObject().put("kind", "refused").put("code", code)
        is Unavailable -> JSONObject().put("kind", "unavailable").put("status", status ?: JSONObject.NULL)
            .apply { if (retryAfter != null) put("retryAfterSeconds", retryAfter) }
    }.toString()

    companion object {
        val offline = Unavailable(null, null)
    }
}

/** What a successful sign-in, renewal or switch answers. */
internal class SessionPayload private constructor(
    val token: String, val me: String, val scope: SessionScope, val team: TeamTarget?, val firstSignIn: Boolean?,
) {
    companion object {
        fun read(body: String): SessionPayload? {
            val data = parse(body)?.optJSONObject("data") ?: return null
            val me = data.optJSONObject("me") ?: return null
            val token = data.string("token") ?: return null
            val user = me.optJSONObject("user")?.string("id") ?: return null
            val context = me.optJSONObject("context")
            val teams = me.optJSONArray("uoaTeams")
            val active = (0 until (teams?.length() ?: 0)).mapNotNull { teams?.optJSONObject(it) }
                .filter { it.opt("active") == true }.singleOrNull()
            val organizationId = active?.string("organizationId")
            val teamId = active?.string("teamId")
            return SessionPayload(token, me.toString(),
                SessionScope(user, context?.string("organizationId").orEmpty(), context?.string("teamId").orEmpty()),
                if (organizationId != null && teamId != null) TeamTarget(organizationId, teamId) else null,
                data.opt("firstSignIn") as? Boolean)
        }
    }
}

internal fun parse(body: String): JSONObject? = try {
    JSONObject(body)
} catch (_: JSONException) {
    null
}

internal fun JSONObject.string(name: String): String? = (opt(name) as? String)?.takeIf { it.isNotEmpty() }

internal class CodeExchange(
    val providerId: String, val code: String, val codeVerifier: String, val redirectUri: String,
    val locale: String?, val theme: String?, val expectedTeam: TeamTarget?,
    /** The organisation whose sign-in the provider showed, said again at the exchange. */
    val organizationId: String? = null,
)

internal class BootstrapInput(
    val bootstrapToken: String, val displayName: String, val email: String, val password: String,
)

internal class PasswordInput(val email: String, val password: String)

internal sealed interface TeamChoice {
    class Local(val organizationId: String, val projectId: String, val teamId: String) : TeamChoice
    class Uoa(val target: TeamTarget) : TeamChoice
}

/** An error JavaScript sees. It names what failed and never carries a value. */
internal class SessionFailure(val code: String, cause: Throwable? = null) : Exception(code, cause)

/** The refresh credentials of one API origin. A read that fails with [SessionFailure] is not an absent credential. */
internal interface CredentialStore {
    fun read(slot: AccountSlot): String?
    fun write(credential: String, slot: AccountSlot)
    fun remove(slot: AccountSlot)
    fun slots(): Set<AccountSlot>
    fun lastUsed(): AccountSlot?
    fun setLastUsed(slot: AccountSlot)
}
