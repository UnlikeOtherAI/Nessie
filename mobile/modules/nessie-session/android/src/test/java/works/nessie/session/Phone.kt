package works.nessie.session

import okhttp3.Request
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject
import java.util.Collections

internal class MemoryStore(private val journal: MutableList<String>) : CredentialStore {
    val held: MutableMap<AccountSlot, String> = Collections.synchronizedMap(mutableMapOf())
    @Volatile var last: AccountSlot? = null
    @Volatile var refusesWrites = false

    override fun read(slot: AccountSlot) = held[slot]
    override fun write(credential: String, slot: AccountSlot) {
        if (refusesWrites) throw SessionFailure("FULL")
        held[slot] = credential
        journal += "store $credential"
    }
    override fun remove(slot: AccountSlot) {
        held.remove(slot)
        journal += "remove $slot"
    }
    override fun slots() = held.keys.toSet()
    override fun lastUsed() = last
    override fun setLastUsed(slot: AccountSlot) { last = slot }
}

/** One phone: its store, its server and what it told JavaScript. */
internal class Phone(vararg accounts: Pair<AccountSlot, String>) {
    val journal: MutableList<String> = Collections.synchronizedList(mutableListOf())
    val store = MemoryStore(journal).apply { held.putAll(accounts) }
    val events: MutableList<SessionOutcome> = Collections.synchronizedList(mutableListOf())
    val requests: MutableList<Request> = Collections.synchronizedList(mutableListOf())
    @Volatile var time = 1_000_000L
    @Volatile private var script: (Request, Int) -> TransportReply = { _, _ -> throw TransportFailure(sent = false) }

    private val host = object : SessionHost {
        override fun now() = time
        override suspend fun pause(millis: Long) { time += millis }
        override fun note(sentence: String) = check(!sentence.contains("cred-") && !sentence.contains("bearer-"))
    }
    val core = SessionCore({ request ->
        requests += request
        journal += "${request.method} ${request.url.encodedPath}"
        script(request, requests.size)
    }, host) { store }.apply {
        bearers.origins = SessionOrigins("https://api.test", "https://app.test/")
        bearers.listener = { events += it }
    }

    /** Counts requests from one again. */
    fun answers(next: (Request, Int) -> TransportReply) {
        requests.clear()
        script = next
    }

    companion object {
        /** A phone signed in to the red team with `cred-1` and `bearer-1`. */
        suspend fun signedIn(): Phone {
            val phone = Phone(AccountSlot.original to "cred-0")
            phone.answers { _, _ -> reply(200, session("bearer-1"), "nessie_refresh=cred-1") }
            check(phone.core.restore(null).session?.token == "bearer-1")
            phone.journal.clear()
            return phone
        }
    }
}

internal val SessionOutcome.session get() = (this as? SessionOutcome.SignedIn)?.session
internal fun Request.sent() = JSONObject(Buffer().also { body?.writeTo(it) }.readUtf8())
internal fun slot(name: String) = requireNotNull(AccountSlot.named(name))

internal fun reply(status: Int, body: JSONObject = JSONObject(), vararg cookies: String, retryAfter: String? = null) =
    TransportReply(status, body.toString(), cookies.map { "$it; Path=/api/auth; HttpOnly; Secure" }, retryAfter)

internal fun refusal(status: Int, code: String, vararg cookies: String, retryAfter: String? = null) = reply(
    status, JSONObject().put("error", JSONObject().put("code", code)), *cookies, retryAfter = retryAfter)

/** [team] is both the local team and the provider's active one. */
internal fun session(token: String, user: String = "ada", team: String = "red"): JSONObject {
    val teams = JSONArray()
        .put(JSONObject().put("organizationId", "org-$team").put("teamId", team).put("active", true))
        .put(JSONObject().put("organizationId", "org-other").put("teamId", "other").put("active", false))
    val me = JSONObject().put("user", JSONObject().put("id", user)).put("uoaTeams", teams)
        .put("context", JSONObject().put("organizationId", "org-$team").put("teamId", team))
    return JSONObject().put("data", JSONObject().put("token", token).put("me", me))
}
