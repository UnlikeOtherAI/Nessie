package works.nessie.chat

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/** A call ringing for this person, read through their own session. A realtime signal carries none of it. */
internal data class IncomingCall(
    val callId: String,
    val channelId: String,
    val channelName: String,
    val callerId: String,
    val callerName: String,
    /** The call record's own `https` meeting address. Nothing else is ever opened. */
    val meetingUri: String,
    val expiresAt: Long,
    val revision: Int,
) {
    /** What the event stream says: a hint to read the call, and nothing more. */
    class Signal(val callId: String, val channelId: String, val revision: Int) {
        companion object {
            fun read(value: JSONObject): Signal? {
                if (!cardUuid.matches(value.text("callId")) || !cardUuid.matches(value.text("channelId"))) return null
                return Signal(value.text("callId"), value.text("channelId"), value.optInt("revision"))
            }
        }
    }

    companion object {
        /** Null unless the call is still ringing for [me], as the record read now says. */
        fun read(record: JSONObject?, signal: Signal?, me: String, now: Long): IncomingCall? {
            val call = record ?: return null
            val meeting = call.text("meetingUri")
            val expires = parseTime(call.text("ringExpiresAt"))?.time ?: 0L
            val matches = signal == null || call.id == signal.callId &&
                call.text("channelId") == signal.channelId && call.optInt("revision") >= signal.revision
            if (!cardUuid.matches(call.id) || !cardUuid.matches(call.text("channelId")) || !matches ||
                call.text("status") !in setOf("ringing", "active") || !meeting.startsWith("https://") ||
                expires <= now ||
                call.rows("invites").none { it.text("userId") == me && it.text("state") == "ringing" }) return null
            return IncomingCall(call.id, call.text("channelId"), call.text("channelName"),
                call.text("startedById"), call.text("startedByDisplayName"), meeting, expires, call.optInt("revision"))
        }
    }
}

/** What the ring screen says once the person has answered. */
internal enum class IncomingCallPresentation {
    Ringing, Open, Missed, Retry, RetryDecline;

    companion object {
        fun failure(code: String?, declining: Boolean) = when (code) {
            "CALL_ALREADY_ACCEPTED" -> Open
            "CALL_NO_LONGER_RINGING" -> Missed
            else -> if (declining) RetryDecline else Retry
        }

        /** The server's own answer to an accept. No code, or a call already accepted, opens the meeting;
         * a call that stopped ringing was missed; anything else asks the person to try again. */
        fun answer(code: String) = when (code) {
            "", "CALL_ALREADY_ACCEPTED" -> Open
            "CALL_NO_LONGER_RINGING" -> Missed
            else -> Retry
        }
    }
}

/** Opening a notification by itself must not ring. Each stream invitation remains independently eligible. */
internal fun hasRingingInvite(live: List<IncomingCall>, shown: IncomingCall?) =
    shown != null && live.any { it.callId == shown.callId && it.channelId == shown.channelId }

/** The invitation stops ringing on an answer. Join remains available until the meeting ends. */
internal data class IncomingCallEnd(val revision: Int, val meetingRevision: Int?) {
    fun meetingHasEnded(call: IncomingCall) = call.revision <= (meetingRevision ?: -1)
}

private class PendingCallAnswer(val callId: String)

/**
 * Rings for calls that arrive while the app is open, from the server's own event stream, and for a call a
 * push tap names. Every ring is read again under the recipient's session before it makes a sound, and it
 * ends by itself when the call is cancelled or answered on another device. All of it runs on the main thread.
 */
internal object IncomingCalls {
    private val terminalInvites = setOf("accepted", "cancelled", "declined", "missed")
    private val terminalCalls = setOf("cancelled", "declined", "ended", "missed")
    private const val readAttempts = 3

    /** The session of the page on screen, which reads and answers every call. */
    private var session: PageSession? = null
    private var scope: String? = null

    /** The call on screen, and what to say about it. */
    var displayed by mutableStateOf<IncomingCall?>(null)
        private set
    var presentation by mutableStateOf(IncomingCallPresentation.Ringing)
        private set
    private var answering by mutableStateOf<PendingCallAnswer?>(null)
    val pending get() = answering != null
    /** The meeting could not be opened on this device. */
    var meetingFailed by mutableStateOf(false)
        private set
    /** The device's ringtone could not be played. The screen still shows the call. */
    var toneFailed by mutableStateOf(false)
        private set

    fun reportTone(failed: Boolean) { toneFailed = failed }

    private val calls = linkedMapOf<String, IncomingCall>()
    /** A call that ended for this person, with the revision it ended at: an older ring cannot revive it. */
    private val tombstones = mutableMapOf<String, IncomingCallEnd>()
    private val lastEventIds = mutableMapOf<String, Long>()
    private val dismissed = mutableSetOf<String>()
    private var deepLinked: IncomingCall? = null
    private var presented: Pair<IncomingCall, IncomingCallPresentation>? = null
    private var verifiedRing by mutableStateOf(false)
    /** A call a push tap named before a page could read it. */
    private var requested: IncomingCall.Signal? = null
    private var now = System.currentTimeMillis()

    private val main = Handler(Looper.getMainLooper())
    private val work = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** Whether any call is followed, so the host keeps a clock for the ones that expire. */
    var tracking by mutableStateOf(false)
        private set
    /** The only call allowed to make a sound is one this session has read. */
    val sounding: Boolean
        get() = verifiedRing && !pending && presentation == IncomingCallPresentation.Ringing

    /** The page on screen speaks for the person from now on. Another person or team starts empty. */
    fun attach(session: PageSession) {
        main.post {
            bind(scopeOf(session))
            this.session = session
            requested?.let { present(it.callId, it.channelId) }
        }
    }

    /** A page went away. Its calls go with it only when the person signed out. */
    fun detach(session: PageSession) {
        main.post {
            if (this.session !== session) return@post
            this.session = null
            if (!session.active()) reset()
        }
    }

    private fun scopeOf(session: PageSession) =
        session.route.generation + "/" + session.route.user + "/" + session.route.team

    private fun bind(next: String) {
        if (scope == next) return
        scope = next
        reset()
    }

    private fun reset() {
        calls.clear()
        tombstones.clear()
        lastEventIds.clear()
        dismissed.clear()
        deepLinked = null
        presented = null
        answering = null
        meetingFailed = false
        refresh()
    }

    /** A push tap or a conversation's `?incomingCall=` address names a call. It is shown only if the
     * authorized read still finds it ringing for this person. The notification has already sounded, so
     * this ring is silent. Safe from any thread. */
    fun present(callId: String, channelId: String) {
        main.post {
            if (!cardUuid.matches(callId) || !cardUuid.matches(channelId)) return@post
            val signal = IncomingCall.Signal(callId, channelId, 0)
            val session = session?.takeIf { it.active() }
            if (session == null || scope == null) {
                requested = signal
                return@post
            }
            requested = null
            work.launch { deepLink(signal, session) }
        }
    }

    private suspend fun deepLink(signal: IncomingCall.Signal, session: PageSession) {
        val call = IncomingCall.read(read(session, signal.channelId), signal, session.route.user,
            System.currentTimeMillis())
        if (call?.callId == signal.callId) {
            deepLinked = call
            refresh()
        }
    }

    /** One frame of the event stream. Nothing that is not a call event is looked at. */
    suspend fun receive(event: PageEvent, session: PageSession) {
        val scope = scopeOf(session)
        bind(scope)
        val name = event.name
        if (!name.startsWith("call.") || !session.active()) return
        // One malformed persisted event must not end a person's ring stream.
        val value = runCatching { JSONObject(event.data) }.getOrNull() ?: return
        if (name == "call.incoming") {
            ring(IncomingCall.Signal.read(value) ?: return, session, 1)
            return
        }
        val eventId = event.cursor.toLongOrNull() ?: return
        // A frame older than one already applied says nothing new. A ring whose read finished late still
        // meets the revision its call ended at.
        if (lastEventIds[scope]?.let { eventId <= it } == true) return
        lastEventIds[scope] = eventId
        val revision = value.optInt("revision")
        if (name == "call.invite.updated" && value.text("userId") == session.route.user &&
            value.text("state") in terminalInvites) {
            end(value.text("callId"), revision)
        } else if (name == "call.updated" && value.text("status") in terminalCalls) {
            end(value.text("callId"), revision, meetingEnded = true)
        } else return
        refresh()
    }

    /** Delivery is only a hint. Every ring, a replayed one too, is read again through this recipient's
     * session. A read that fails is asked twice more before it is given up. */
    private suspend fun ring(signal: IncomingCall.Signal, session: PageSession, attempt: Int) {
        if (tombstones[signal.callId]?.let { signal.revision <= it.revision } == true) return
        val record = try {
            read(session, signal.channelId)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (error.accessLost || attempt >= readAttempts || !session.active()) return
            delay(3_000)
            return ring(signal, session, attempt + 1)
        }
        if (!session.active()) return
        now = System.currentTimeMillis()
        val call = IncomingCall.read(record, signal, session.route.user, now) ?: return
        val current = calls[call.callId]
        if (call.expiresAt > now && (current == null || call.revision >= current.revision) &&
            tombstones[call.callId]?.let { call.revision > it.revision } != false) {
            calls[call.callId] = call
        }
        refresh()
    }

    private suspend fun read(session: PageSession, channelId: String): JSONObject? {
        val call = session.page("/api/v1/messaging/channels/${segment(channelId)}/call").optJSONObject("data")
        if (!session.active()) return null
        return call
    }

    /** The call ended for this person: cancelled, or answered somewhere else. */
    private fun end(callId: String, revision: Int, meetingEnded: Boolean = false) {
        val previous = tombstones[callId]
        if (revision >= (previous?.revision ?: -1) && revision >= (calls[callId]?.revision ?: -1)) {
            tombstones[callId] = IncomingCallEnd(revision, if (meetingEnded) revision else previous?.meetingRevision)
            calls.remove(callId)
        }
    }

    /** Once a second while calls are followed: one that stopped ringing leaves by itself. */
    fun tick() = refresh()

    private fun liveInvitation(call: IncomingCall) =
        call.expiresAt > now && call.revision > (tombstones[call.callId]?.revision ?: -1)

    private fun refresh() {
        now = System.currentTimeMillis()
        deepLinked = deepLinked?.takeIf(::liveInvitation)
        presented = presented?.takeUnless { (call, result) ->
            val retry = result == IncomingCallPresentation.Retry || result == IncomingCallPresentation.RetryDecline
            tombstones[call.callId]?.meetingHasEnded(call) == true || (retry && !liveInvitation(call))
        }
        val live = calls.values.filter(::liveInvitation).sortedBy { it.expiresAt }
        val shown = presented?.first ?: deepLinked ?: live.firstOrNull { it.callId !in dismissed }
        if (shown != null && answering?.callId != shown.callId) answering = null
        verifiedRing = hasRingingInvite(live, shown)
        if (displayed != shown) {
            displayed = shown
            meetingFailed = false
            toneFailed = false
        }
        presentation = presented?.second ?: IncomingCallPresentation.Ringing
        tracking = live.isNotEmpty() || deepLinked != null || presented != null
    }

    private fun show(call: IncomingCall, answer: IncomingCallPresentation) {
        presented = call to answer
        refresh()
    }

    /** Accepts: the meeting opens at once, and the server is told. */
    fun accept(context: Context) {
        val target = displayed ?: return
        if (pending) return
        if (presentation == IncomingCallPresentation.Ringing) join(context)
        answer(target, "accept")
    }

    fun decline() {
        val target = displayed ?: return
        if (!pending) answer(target, "decline")
    }

    private fun answer(call: IncomingCall, action: String) {
        val session = session?.takeIf { it.active() }
        if (session == null) {
            show(call, IncomingCallPresentation.failure(null, action == "decline"))
            return
        }
        val request = PendingCallAnswer(call.callId)
        answering = request
        work.launch {
            try {
                val result = session.post("/api/v1/messaging/calls/${segment(call.callId)}/$action", JSONObject())
                // The server's stable answer to an accept; nothing else is read from its words.
                if (session.active() && answering === request) {
                    if (action == "accept") show(call, IncomingCallPresentation.answer(result.text("code")))
                    else if (displayed?.callId == call.callId) close()
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (session.active() && answering === request) {
                    val code = (error as? PageFailure)?.detail?.text("code")?.takeIf(String::isNotEmpty)
                    show(call, IncomingCallPresentation.failure(code, action == "decline"))
                }
            } finally {
                if (answering === request) answering = null
            }
        }
    }

    /** The meeting opens in its provider's own app or in the browser, never inside Nessie. */
    fun join(context: Context) {
        val uri = displayed?.meetingUri?.let(Uri::parse) ?: return
        if (uri.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null) return
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Exception) {
            // No app on the device takes the address: the screen says so and keeps the link.
            meetingFailed = true
        }
    }

    /** Closes the screen. A call still ringing will not ring again in this visit. */
    fun close() {
        displayed?.let {
            dismissed.add(it.callId)
            if (deepLinked?.callId == it.callId) deepLinked = null
            if (presented?.first?.callId == it.callId) presented = null
        }
        answering = null
        meetingFailed = false
        refresh()
    }
}
