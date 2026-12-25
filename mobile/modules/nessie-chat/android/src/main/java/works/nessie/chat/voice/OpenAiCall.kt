package works.nessie.chat

import android.content.Context
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** How long a call without a connection keeps trying before it ends. */
private const val LOST_LIMIT = 30_000L

/**
 * OpenAI's voice over WebRTC (`openai-webrtc-transport.ts`): sound both ways with OpenAI itself, and the call's
 * words, hand-overs and seconds on Nessie's socket. Voice, instructions and history are set by Nessie when it
 * creates the session. [offer] is made before Nessie is asked for a call; [release] drops it when Nessie picks
 * another provider.
 */
internal class OpenAiCall(
    private val context: Context, private val call: AgentCall, private val audio: VoiceAudio,
    private val transcript: CallTranscript, private val elapsed: () -> Long, private val turnEnded: () -> Job?,
) {
    private sealed interface Signal {
        /** `null` is a connection that was lost. */
        class Spoken(val from: OpenAiPeer, val event: OpenAiEvent?) : Signal
        object Renew : Signal
        class Renewed(val peer: OpenAiPeer, val lease: JSONObject) : Signal
        class Refused(val failure: Exception) : Signal
        class Say(val text: String) : Signal
        object MicrophoneFailed : Signal
        /** The person muted the call, or the phone took its sound away or gave it back. */
        object Input : Signal
    }

    private val signals = Channel<Signal>(512)
    private val peers = mutableSetOf<OpenAiPeer>()
    private var media: OpenAiMedia? = null
    private var peer: OpenAiPeer? = null
    private var renewal: Job? = null
    private var renewing = false
    private var creditEnding: Job? = null
    private var lostAt: Long? = null
    private var recorded: Job? = null
    private lateinit var lease: JSONObject
    private lateinit var record: VoiceTranscriptStream

    /** `null` on a phone that cannot make one; it still places the calls of the other providers. */
    suspend fun offer(): String? = try {
        val opened = OpenAiMedia(context) { signals.trySend(Signal.MicrophoneFailed) }
        media = opened
        val first = connection(opened)
        peer = first
        first.offer()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        unavailable()
    } catch (_: UnsatisfiedLinkError) {
        unavailable()
    }

    private fun unavailable(): String? {
        Log.w("NessieVoice", "A WebRTC offer could not be made")
        release()
        return null
    }

    private fun connection(from: OpenAiMedia) =
        OpenAiPeer(from) { source, event -> signals.trySend(Signal.Spoken(source, event)) }
            .also { synchronized(peers) { peers.add(it) } }

    private fun drop(old: OpenAiPeer) {
        old.close()
        synchronized(peers) { peers.remove(old) }
    }

    fun release() {
        synchronized(peers) { peers.toList().also { peers.clear() } }.forEach { it.close() }
        peer = null
        media?.release()
        media = null
    }

    suspend fun run(session: JSONObject, stream: VoiceTranscriptStream) {
        lease = session
        record = stream
        try {
            coroutineScope {
                val first = checkNotNull(peer)
                audio.takeFocus()
                stream.open(this)
                first.attach(session.text("sdpAnswer"))
                call.update { it.copy(live = true, startedAt = it.startedAt ?: System.currentTimeMillis()) }
                scheduleRenewal(this)
                launch {
                    call.state.map { it.muted to it.held }.distinctUntilChanged()
                        .collect { signals.send(Signal.Input) }
                }
                for (signal in signals) handle(this, signal)
            }
        } finally {
            withContext(NonCancellable) {
                peer?.finish()
                release()
            }
        }
    }

    private fun handle(scope: CoroutineScope, signal: Signal) {
        when (signal) {
            is Signal.Spoken -> {
                val event = signal.event
                if (signal.from !== peer) return
                if (event != null) heard(scope, event)
                else {
                    lostAt = System.currentTimeMillis()
                    renew(scope)
                }
            }
            Signal.Renew -> renew(scope)
            is Signal.Renewed -> adopt(scope, signal)
            is Signal.Refused -> refused(scope, signal.failure)
            is Signal.Say -> peer?.say(signal.text)
            Signal.MicrophoneFailed -> throw VoiceAudioFailure()
            Signal.Input -> setInput()
        }
    }

    private fun setInput() {
        val state = call.state.value
        val silent = state.muted || state.held
        media?.setInput(silent, state.held)
        peer?.setSilent(silent)
    }

    private fun heard(scope: CoroutineScope, event: OpenAiEvent) {
        val speaking = transcript.record(event, elapsed()) { recorded = turnEnded() }
        call.update {
            it.copy(
                lines = transcript.recent(50),
                speaking = if (it.held || it.ending) it.speaking else speaking ?: it.speaking,
                caption = if (transcript.speaking == "assistant") {
                    transcript.recent(1).lastOrNull()?.text.orEmpty().takeLast(512)
                } else "",
            )
        }
        when (event) {
            OpenAiEvent.Started -> peer?.begin()
            is OpenAiEvent.Usage -> record.report(event, lease.text("ledgerSessionId"), lease.text("model"))
            is OpenAiEvent.Delegation -> scope.launch { answer(event.id) }
            else -> Unit
        }
    }

    /** Nessie reads what was said from the record, so the lines go first. */
    private suspend fun answer(delegation: String) {
        recorded?.join()
        val words = try { record.handOff(delegation, elapsed()) }
        catch (failure: VoiceHandOffFailure) { failure.message ?: VOICE_HAND_OFF_FAILED }
        peer?.say(words, delegation)
    }

    // Renewing

    private fun timeLeft() = parseTime(lease.text("expiresAt"))?.let { it.time - System.currentTimeMillis() } ?: 0

    private fun scheduleRenewal(
        scope: CoroutineScope, after: Long = (timeLeft() - VOICE_RENEW_LEAD).coerceAtLeast(VOICE_RENEW_RETRY),
    ) {
        renewal?.cancel()
        renewal = scope.launch {
            delay(after)
            signals.send(Signal.Renew)
        }
    }

    /** Opens the next connection beside this one; [adopt] closes this one. */
    private fun renew(scope: CoroutineScope) {
        val from = media ?: return
        if (renewing) return
        renewing = true
        scope.launch {
            val next = connection(from)
            val answer = try {
                val renewed = call.api.session(lease.text("voiceSessionId"), "rotate",
                    JSONObject().put("sdp", next.offer()))
                next.attach(renewed.text("sdpAnswer"))
                Signal.Renewed(next, renewed)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                drop(next)
                Signal.Refused(failure)
            }
            signals.send(answer)
        }
    }

    private fun adopt(scope: CoroutineScope, renewed: Signal.Renewed) {
        renewing = false
        val previous = peer
        lease = renewed.lease
        peer = renewed.peer
        // Its session may have begun before it took over, when nobody listened to it.
        renewed.peer.setSilent(call.state.value.let { it.muted || it.held })
        previous?.let(::drop)
        // Topped up in time: the call simply carries on.
        creditEnding?.cancel()
        creditEnding = null
        lostAt = null
        scheduleRenewal(scope)
        if (renewed.peer.lost) {
            lostAt = System.currentTimeMillis()
            renew(scope)
        }
    }

    private fun refused(scope: CoroutineScope, failure: Exception) {
        renewing = false
        val lost = lostAt
        val ending = creditEnding != null
        if (failure.outOfVoiceCredits()) endForCredits(scope)
        val retries = failure.passingVoiceFault() && !ending && timeLeft() > VOICE_RENEW_RETRY * 2
        when {
            // A renewal that failed leaves the call on the connection it has; one without a connection ends soon.
            lost != null && (!retries || System.currentTimeMillis() - lost > LOST_LIMIT) ->
                if (creditEnding != null) hangUpForCredits() else throw failure
            retries -> scheduleRenewal(scope, VOICE_RENEW_RETRY)
        }
    }

    private fun endForCredits(scope: CoroutineScope) {
        if (creditEnding != null) return
        renewal?.cancel()
        val expiry = System.currentTimeMillis() + timeLeft()
        creditEnding = scope.launch {
            creditEndingSteps(expiry,
                warn = { scope.launch(Dispatchers.IO) { audio.warn() } },
                askAgain = { signals.send(Signal.Renew) },
                farewell = { signals.send(Signal.Say(VOICE_CREDIT_FAREWELL)) },
                hangUp = ::hangUpForCredits)
        }
    }

    private fun hangUpForCredits() {
        call.endedForCredits = true
        call.stop()
    }
}
