package works.nessie.chat

import android.content.Context
import android.os.SystemClock
import android.util.Base64
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import okhttp3.*
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** A single reader orders turns, cut-offs and credential changes. Slow tool
 * and usage requests never occupy the socket reader or microphone thread. */
internal class AgentLiveSession(private val app: Context, private val call: AgentCall) {
    private val ledger = VoiceLedger(app, call.api)
    private val audio = VoiceAudio(app, call)
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .pingInterval(15, TimeUnit.SECONDS).build()
    private val transcript = CallTranscript()
    private val started = SystemClock.elapsedRealtime()
    private val signals = Channel<Signal>(512)
    private var turns: CoroutineScope? = null
    private var activeTools = 0
    private var reload = false
    private var handle = ""
    private var capturing = false
    private var seeded = false
    private var attempts = 0
    private var renewal: Job? = null
    private var renewing = false
    private var creditEnding: Job? = null
    private lateinit var config: JSONObject
    private lateinit var lease: JSONObject
    private lateinit var id: String
    private lateinit var record: VoiceTranscriptStream
    private val recording = Mutex()
    @Volatile private var socket: WebSocket? = null
    private fun elapsed() = SystemClock.elapsedRealtime() - started

    private sealed interface Signal {
        class Frame(val from: WebSocket, val data: String?) : Signal
        class Tool(val answer: String, val catalog: JSONObject?) : Signal
        class Reply(val text: String) : Signal
        /** The credential is due, and the answer to asking for the next one. */
        object Renew : Signal
        class Lease(val next: JSONObject?, val failure: Exception?) : Signal
    }

    suspend fun run() {
        // Nessie picks the provider from the agent's voice. An OpenAI call needs this phone's offer at once.
        val openAi = OpenAiCall(app, call, audio, transcript, ::elapsed, ::recordTurn)
        try {
            config = call.api.start(openAi.offer())
            if (config.text("transport") != OPENAI_TRANSPORT) openAi.release()
            run(openAi)
        } finally {
            withContext(NonCancellable) { openAi.release() }
        }
    }

    private suspend fun run(openAi: OpenAiCall) {
        lease = config
        id = config.getString("voiceSessionId")
        ledger.begin(config)
        record = VoiceTranscriptStream(call.api, id)
        try {
            // No duration ends a call: somebody hangs up, or the credits run out.
            coroutineScope {
                turns = this
                val live = launch {
                    when (config.text("transport")) {
                        FISH_TRANSPORT -> fishCall()
                        OPENAI_TRANSPORT -> openAi.run(config, record)
                        else -> connectAndListen()
                    }
                }
                call.end.await()
                live.cancelAndJoin()
                turns = null
            }
        } finally {
            call.update { it.finishTurn().copy(ending = true, live = false) }
            socket?.cancel()
            signals.close()
            audio.release()
            withContext(NonCancellable) {
                val duration = elapsed()
                val endedFor = if (call.endedForCredits) "credits_exhausted" else null
                recording.withLock { record.finish(transcript.lines, duration, endedFor) }
                if (config.text("transport") == OPENAI_TRANSPORT) record.end(duration)
                // What Nessie has not said it holds is kept on the device and delivered as the last batch.
                val left = JSONArray()
                for (index in record.accepted until transcript.lines.length()) left.put(transcript.lines.get(index))
                ledger.finish(id, left, duration, endedFor, unfinished = record.batched && !record.complete)
                ledger.drain()
                record.close()
            }
        }
    }

    private fun open() {
        val setup = liveSetup(config, lease, handle)
        socket = client.newWebSocket(liveRequest(lease), object : WebSocketListener() {
            private fun offer(ws: WebSocket, frame: String?) {
                if (!signals.trySend(Signal.Frame(ws, frame)).isSuccess) {
                    ws.cancel()
                    signals.close(IllegalStateException("Live socket overflow"))
                }
            }
            override fun onOpen(webSocket: WebSocket, response: Response) { webSocket.send(setup) }
            override fun onMessage(webSocket: WebSocket, text: String) = offer(webSocket, text)
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) = offer(webSocket, bytes.utf8())
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = offer(webSocket, null)
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                offer(webSocket, null)
            }
        })
    }

    private suspend fun reconnect(scope: CoroutineScope) {
        call.update { it.copy(live = false) }
        audio.interrupt()
        socket?.cancel()
        socket = null
        val resumable = !seeded || handle.isNotEmpty()
        if (creditEnding != null && (attempts >= 3 || !resumable)) return hangUpForCredits()
        check(++attempts <= 3 && resumable)
        delay(400L * attempts)
        // A call running out of credits resumes on the lease it has: another would only be refused.
        if (creditEnding == null) {
            try {
                adopt(scope, call.api.session(id, "rotate"))
            } catch (failure: PageFailure) {
                if (!failure.outOfVoiceCredits()) throw failure
                endForCredits(scope)
            }
        }
        reload = false
        open()
    }

    private fun adopt(scope: CoroutineScope, next: JSONObject) {
        check(next.text("voiceSessionId") == id)
        lease = next
        // Topped up in time: the call simply carries on.
        creditEnding?.cancel()
        creditEnding = null
        scheduleRenewal(scope)
    }

    private fun timeLeft() = parseTime(lease.text("expiresAt"))?.let { it.time - System.currentTimeMillis() }

    private fun scheduleRenewal(scope: CoroutineScope, after: Long? = null) {
        renewal?.cancel()
        val wait = after ?: timeLeft()?.let { (it - VOICE_RENEW_LEAD).coerceAtLeast(VOICE_RENEW_RETRY) } ?: return
        renewal = scope.launch {
            delay(wait)
            signals.send(Signal.Renew)
        }
    }

    private fun renew(scope: CoroutineScope) {
        if (renewing) return
        renewing = true
        scope.launch {
            val answer = try {
                Signal.Lease(call.api.session(id, "rotate"), null)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (failure: Exception) { Signal.Lease(null, failure) }
            signals.send(answer)
        }
    }

    private fun refused(scope: CoroutineScope, failure: Exception) {
        val left = timeLeft() ?: 0
        when {
            failure.outOfVoiceCredits() -> endForCredits(scope)
            creditEnding != null -> Unit
            failure.passingVoiceFault() && left > VOICE_RENEW_RETRY * 2 -> scheduleRenewal(scope, VOICE_RENEW_RETRY)
            else -> throw failure
        }
    }

    private fun endForCredits(scope: CoroutineScope) {
        if (creditEnding != null) return
        renewal?.cancel()
        val expiry = System.currentTimeMillis() + (timeLeft() ?: 0)
        creditEnding = scope.launch {
            creditEndingSteps(expiry,
                warn = { scope.launch(Dispatchers.IO) { audio.warn() } },
                askAgain = { signals.send(Signal.Renew) },
                farewell = { signals.send(Signal.Reply(VOICE_CREDIT_FAREWELL)) },
                hangUp = ::hangUpForCredits)
        }
    }

    private fun hangUpForCredits() {
        call.endedForCredits = true
        call.stop()
    }

    private suspend fun connectAndListen() = coroutineScope {
        open()
        scheduleRenewal(this)
        launch { ledger.drain() }
        val pending = ArrayDeque<String>()
        var deadline = elapsed() + 20000
        while (isActive) {
            val signal = if (call.state.value.live) signals.receive()
                else withTimeoutOrNull((deadline - elapsed()).coerceAtLeast(1)) { signals.receive() }
            var rotate = signal == null
            when (signal) {
                is Signal.Frame -> {
                    if (signal.from != socket) continue
                    if (signal.data == null) rotate = true
                    else {
                        val frame = JSONObject(signal.data)
                        if (frame.has("error")) error("Voice connection refused")
                        if (frame.has("setupComplete")) ready(this)
                        frame.optJSONObject("usageMetadata")?.let {
                            ledger.record(id, lease, it)
                            launch { ledger.drain() }
                        }
                        frame.optJSONObject("serverContent")?.let { content(it) }
                        for (function in frame.obj("toolCall").rows("functionCalls")) {
                            activeTools++
                            dispatch(this, function)
                        }
                        val resume = frame.obj("sessionResumptionUpdate")
                        if (resume.optBoolean("resumable") && resume.text("newHandle").isNotBlank()) {
                            handle = resume.getString("newHandle")
                            if (reload && activeTools == 0 && pending.isEmpty() && creditEnding == null) rotate = true
                        }
                        if (frame.has("goAway") && creditEnding == null) rotate = true
                    }
                }
                is Signal.Tool -> {
                    activeTools--
                    pending.add(signal.answer)
                    val catalog = signal.catalog
                    if (catalog != null && catalog.optInt("sequence") > lease.optInt("catalogSequence") &&
                        catalog.text("revision") != lease.text("catalogRevision")) reload = true
                }
                is Signal.Reply -> pending.add(liveInput(JSONObject().put("text", signal.text)))
                Signal.Renew -> renew(this)
                is Signal.Lease -> {
                    renewing = false
                    signal.failure?.let { refused(this, it) }
                    signal.next?.let {
                        adopt(this, it)
                        // Without a resumption handle the old socket carries on until Google closes it.
                        if (!seeded || handle.isNotEmpty()) {
                            call.update { state -> state.copy(live = false) }
                            socket?.cancel()
                            open()
                            deadline = elapsed() + 20000
                        }
                    }
                }
                null -> Unit
            }
            if (rotate) {
                reconnect(this)
                deadline = elapsed() + 20000
            }
            while (call.state.value.live && pending.isNotEmpty()) {
                if (socket?.send(pending.first()) != true) break
                pending.removeFirst()
            }
        }
    }

    private suspend fun fishCall() = coroutineScope {
        launch { ledger.drain() }
        FishCall(call, config, audio, client, transcript, ::elapsed) { recordTurn() }.run()
    }

    /** Sends the lines finished so far; the job ends once they are on their way. */
    private fun recordTurn(): Job? {
        val finished = JSONArray(transcript.lines.toString())
        return turns?.launch { recording.withLock { record.send(finished) } }
    }

    private fun ready(scope: CoroutineScope) {
        attempts = 0
        if (!seeded) {
            liveHistory(config)?.let { check(socket?.send(it) == true) }
            seeded = true
        }
        call.update { it.copy(live = true, startedAt = it.startedAt ?: System.currentTimeMillis()) }
        if (!capturing) {
            capturing = true
            audio.start(scope) { bytes ->
                val active = socket
                if (active != null && active.queueSize() < 64000) active.send(livePcm(bytes))
            }
        }
    }

    private fun content(data: JSONObject) {
        transcript.append("user", data.obj("inputTranscription").text("text"), elapsed())
        val caption = transcript.append("assistant", data.obj("outputTranscription").text("text"), elapsed())
        if (caption.isNotBlank()) call.update { it.copy(caption = caption.takeLast(512)) }
        call.update { state -> state.copy(lines = transcript.recent(50)) }
        for (part in data.obj("modelTurn").rows("parts")) {
            val item = part.obj("inlineData")
            if (item.text("mimeType").startsWith("audio/pcm") && item.text("data").isNotEmpty()) {
                val pcm = Base64.decode(item.getString("data"), Base64.DEFAULT)
                if (pcm.isNotEmpty()) {
                    call.update { if (it.held || it.ending || it.speaking) it else it.copy(speaking = true) }
                    audio.play(pcm)
                }
            }
        }
        if (data.optBoolean("interrupted")) audio.interrupt()
        if (data.optBoolean("turnComplete") || data.optBoolean("interrupted")) {
            call.update { it.finishTurn() }
            transcript.turnComplete()
            recordTurn()
        }
    }

    private fun dispatch(scope: CoroutineScope, function: JSONObject) {
        val name = function.text("name")
        val key = function.id.ifEmpty { name }
        val args = function.obj("args")
        val declared = lease.rows("functionDeclarations").any { it.text("name") == name }
        scope.launch {
            var catalog: JSONObject? = null
            val result = try {
                check(declared && key.isNotBlank())
                if (name == "pa_send") {
                    val text = args.getString("text").trim()
                    check(text.isNotEmpty())
                    val sent = call.api.session(id, "pa-send", JSONObject().put("text", text), key)
                    val message = sent.getString("messageId")
                    scope.launch { call.api.awaitReply(id, message) { signals.send(Signal.Reply(it)) } }
                    JSONObject().put("ok", true).put("status", "working")
                } else {
                    val answer = call.api.session(id, "tool-call",
                        JSONObject().put("providerCallId", key).put("name", name).put("args", args))
                    catalog = answer.optJSONObject("catalog")
                    answer.get("result")
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { JSONObject().put("ok", false).put("error", "VOICE_TOOL_FAILED") }
            signals.send(Signal.Tool(toolResponse(key, name, result), catalog))
        }
    }
}
