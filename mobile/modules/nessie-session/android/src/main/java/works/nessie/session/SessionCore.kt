package works.nessie.session

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import org.json.JSONObject
import java.util.UUID
import kotlin.math.ceil

/** What the session needs from the device, so that a test can stand in for it. */
internal interface SessionHost {
    /** Milliseconds from any fixed point. It keeps counting while the device sleeps. */
    fun now(): Long
    suspend fun pause(millis: Long)
    /** A fixed sentence for the log. It never carries a value. */
    fun note(sentence: String)
}

/**
 * Owns every refresh credential of this app and makes every call that carries one.
 *
 * Rotation is the danger here. The server retires a credential when it hands out the next one, so the next
 * one is stored before anybody sees the bearer that came with it, and calls run one at a time. A caller
 * that goes away cannot stop a rotation half way: each call runs in a scope of its own.
 */
internal class SessionCore(
    val transport: SessionTransport, val host: SessionHost, private val makeStore: (SessionOrigins) -> CredentialStore,
) {
    class Place(val origins: SessionOrigins, val store: CredentialStore)
    private class Rotation(val slot: AccountSlot) { lateinit var task: Deferred<SessionOutcome> }

    val bearers = SessionBearers()
    @Volatile var current: SignedInSession? = null
    /** Rotated credentials the device has not been able to store yet. */
    val unsaved = mutableMapOf<AccountSlot, String>()
    private val limits = mutableMapOf<AccountSlot, Long>()
    private var active: Place? = null

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val queue = Any()
    private var tail: Job? = null
    private var joinable: Rotation? = null

    // What native screens use

    /** A newer bearer for the same person and team, or null. Simultaneous refusals share one rotation. */
    suspend fun renew(rejected: String): String? {
        replacement(rejected)?.let { return it }
        val session = current?.takeIf { it.token == rejected } ?: return null
        refreshing(session.slot, rejected).await()
        return replacement(rejected)
    }

    private fun replacement(rejected: String): String? = current?.takeIf {
        it.token != rejected && bearers.generation(rejected) == it.generation
    }?.token

    // What JavaScript uses

    /**
     * No slot is the current account, or the one last used on this device. An account the person signed out
     * of stays signed out: no other account opens in its place.
     */
    suspend fun restore(slot: AccountSlot?): SessionOutcome {
        val chosen = try {
            slot ?: current?.slot ?: enqueue { place()?.store?.lastUsed() }.await() ?: AccountSlot.original
        } catch (_: SessionFailure) {
            host.note("The last used account could not be read.")
            return SessionOutcome.offline
        }
        return refreshing(chosen, null).await()
    }

    // One call at a time

    fun place(): Place? {
        val origins = bearers.origins ?: return null
        active?.takeIf { it.origins == origins }?.let { return it }
        // Another server shares no account, credential or limit with the last one.
        current = null
        unsaved.clear()
        limits.clear()
        return Place(origins, makeStore(origins)).also { active = it }
    }

    fun <T> enqueue(work: suspend () -> T): Deferred<T> = synchronized(queue) {
        val previous = tail
        // A later renewal must see what this call leaves behind.
        joinable = null
        scope.async {
            previous?.join()
            work()
        }.also { tail = it }
    }

    /** [rejected] is set when a native screen asked. JavaScript then hears the result as an event. */
    private fun refreshing(slot: AccountSlot, rejected: String?): Deferred<SessionOutcome> {
        synchronized(queue) {
            joinable?.takeIf { it.slot == slot }?.let { return it.task }
            val rotation = Rotation(slot)
            rotation.task = enqueue {
                try {
                    runRefresh(slot, rejected)
                } finally {
                    synchronized(queue) { if (joinable === rotation) joinable = null }
                }
            }
            joinable = rotation
            return rotation.task
        }
    }

    private suspend fun runRefresh(slot: AccountSlot, rejected: String?): SessionOutcome {
        val session = current
        if (rejected != null && session?.token != rejected) {
            return if (session == null) SessionOutcome.SignedOut(null) else SessionOutcome.SignedIn(session)
        }
        val outcome = refresh(slot)
        if (rejected != null && outcome.settles) bearers.announce(outcome)
        return outcome
    }

    // Rotation

    /** [locale] is a language the identity service has to save with this renewal. */
    suspend fun refresh(slot: AccountSlot, locale: String? = null): SessionOutcome {
        val place = place() ?: return SessionOutcome.offline
        limitOn(slot)?.let { return SessionOutcome.Unavailable(429, it) }
        val credential = try {
            credential(slot, place)
        } catch (_: SessionFailure) {
            host.note("The credential could not be read.")
            return SessionOutcome.offline
        }
        if (credential == null) {
            if (current?.slot == slot) current = null
            return SessionOutcome.SignedOut(null)
        }
        val fields = JSONObject()
        if (locale != null) fields.put("locale", locale)
        val answer = deliver(SessionCall("POST", "/api/auth/refresh", fields), slot, credential, place, 2)
        val kept = keep(answer.change, slot, place)
        if (answer.status == 401 || answer.change == CredentialChange.Cleared) return end(slot, answer.code, place)
        if (answer.status == 429) limit(slot, answer.retryAfter)
        val payload = answer.payload ?: return outcome(answer)
        if (!kept || answer.change == null) return SessionOutcome.Unavailable(answer.status, null)
        limits.remove(slot)
        return SessionOutcome.SignedIn(admit(payload, slot, place))
    }

    /**
     * Sends one call. When its answer is lost the server may have rotated the credential already, and answers
     * the same call with the same successor for a minute, so the call is repeated as it was.
     */
    suspend fun deliver(
        call: SessionCall, slot: AccountSlot, credential: String?, place: Place, replays: Int,
    ): SessionAnswer {
        val cookies = if (credential == null) emptyMap() else mapOf(slot to credential)
        val request = call.request(place.origins, slot, cookies)
        var attempt = 0
        while (true) {
            val answer = try {
                SessionAnswer.of(transport.send(request), slot)
            } catch (failure: TransportFailure) {
                SessionAnswer.missing(lost = failure.sent)
            }
            if (!answer.uncertain || attempt >= minOf(replays, replayPauses.size)) return answer
            host.pause(replayPauses[attempt])
            attempt += 1
        }
    }

    // Credentials

    fun credential(slot: AccountSlot, place: Place): String? {
        val waiting = unsaved[slot] ?: return place.store.read(slot)
        place.store.write(waiting, slot)
        unsaved.remove(slot)
        return waiting
    }

    /**
     * False when a rotated credential could not be stored. Its bearer must then stay unused; the credential
     * waits in memory and is stored before the next call.
     */
    fun keep(change: CredentialChange?, slot: AccountSlot, place: Place): Boolean {
        if (change !is CredentialChange.Replaced) return true
        return try {
            place.store.write(change.credential, slot)
            unsaved.remove(slot)
            true
        } catch (_: SessionFailure) {
            host.note("A renewed credential could not be stored.")
            unsaved[slot] = change.credential
            false
        }
    }

    fun end(slot: AccountSlot, code: String?, place: Place): SessionOutcome {
        unsaved.remove(slot)
        limits.remove(slot)
        if (current?.slot == slot) current = null
        try {
            place.store.remove(slot)
        } catch (_: SessionFailure) {
            // It is already useless: the server has ended it, and says so again if it is ever sent.
            host.note("An ended credential could not be removed.")
        }
        return SessionOutcome.SignedOut(code)
    }

    fun admit(payload: SessionPayload, slot: AccountSlot, place: Place): SignedInSession {
        val previous = current
        val generation = previous?.takeIf { it.scope == payload.scope }?.generation ?: UUID.randomUUID().toString()
        val session = SignedInSession(
            slot, payload.token, payload.me, payload.scope, payload.team, generation, payload.firstSignIn)
        // Known before it is current, so a screen never holds a bearer nobody recognises.
        bearers.record(session.token, generation)
        current = session
        if (previous?.slot != slot) {
            try {
                place.store.setLastUsed(slot)
            } catch (_: SessionFailure) {
                host.note("The last used account could not be stored.")
            }
        }
        return session
    }

    // Refusals

    /** Whole seconds until this slot may be used again. */
    fun limitOn(slot: AccountSlot): Int? {
        val left = (limits[slot] ?: return null) - host.now()
        return if (left > 0) ceil(left / 1_000.0).toInt() else null
    }

    fun limit(slot: AccountSlot, seconds: Int?) {
        limits[slot] = host.now() + (seconds ?: DEFAULT_LIMIT) * 1_000L
    }

    /** An answer that carries no session, for a call that leaves the current session as it was. */
    fun outcome(answer: SessionAnswer, target: TeamTarget? = null): SessionOutcome {
        val status = answer.status ?: return SessionOutcome.offline
        val code = answer.code
        if (code != null && code in SessionAnswer.proofCodes) return SessionOutcome.Reauthorise(code, target)
        if (status in 400..499 && status != 429 && status != 408) return SessionOutcome.Refused(code ?: "HTTP_$status")
        return SessionOutcome.Unavailable(status,
            if (status == 429) answer.retryAfter ?: DEFAULT_LIMIT else answer.retryAfter)
    }

    companion object {
        const val ACCOUNT_LIMIT = 6
        /** How long to wait when the server refuses for frequency without saying for how long. */
        const val DEFAULT_LIMIT = 600
        private val replayPauses = longArrayOf(500, 2_000)
    }
}

/** The part of the session that is read without waiting: which server, and which bearers are its own. */
internal class SessionBearers {
    private val issued = ArrayDeque<Pair<String, String>>()
    @Volatile var origins: SessionOrigins? = null
    @Volatile var listener: ((SessionOutcome) -> Unit)? = null

    @Synchronized fun record(token: String, generation: String) {
        issued.addLast(token to generation)
        if (issued.size > REMEMBERED) issued.removeFirst()
    }

    @Synchronized fun generation(token: String): String? = issued.lastOrNull { it.first == token }?.second

    fun announce(outcome: SessionOutcome) { listener?.invoke(outcome) }

    private companion object {
        /** Screens replace their bearer at the first refusal, so only a few old ones are ever asked about. */
        const val REMEMBERED = 32
    }
}
