package works.nessie.chat

import android.content.Context
import android.os.SystemClock
import android.util.Base64
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import okhttp3.*
import okio.ByteString
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/** A single reader orders turns, cut-offs and credential changes. Slow tool
 * and usage requests never occupy the socket reader or microphone thread. */
internal class AgentLiveSession(context: Context, private val call: AgentCall) {
    private val ledger = VoiceLedger(context, call.api)
    private val audio = VoiceAudio(context, call)
    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .pingInterval(15, TimeUnit.SECONDS).build()
    private val transcript = CallTranscript()
    private val started = SystemClock.elapsedRealtime()
    private val signals = Channel<Signal>(512)
    private val invoked = mutableSetOf<String>()
    private var activeTools = 0
    private var reload = false
    private var handle = ""
    private var capturing = false
    private var seeded = false
    private var attempts = 0
    private lateinit var config: JSONObject
    private lateinit var lease: JSONObject
    private lateinit var id: String
    @Volatile private var socket: WebSocket? = null
    private fun elapsed() = SystemClock.elapsedRealtime() - started

    private sealed interface Signal {
        class Frame(val from: WebSocket, val data: String?) : Signal
        class Tool(val answer: String, val catalog: JSONObject?) : Signal
        class Reply(val text: String) : Signal
    }

    suspend fun run() {
        config = call.api.start()
        lease = config
        id = config.getString("voiceSessionId")
        ledger.begin(config)
        try {
            val limit = config.getJSONObject("limits").getLong("maxDurationMs")
            withTimeoutOrNull((limit - elapsed()).coerceAtLeast(1)) {
                coroutineScope {
                    val live = launch { connectAndListen() }
                    call.end.await()
                    live.cancelAndJoin()
                }
            }
        } finally {
            call.update { it.finishTurn().copy(ending = true, live = false) }
            socket?.cancel()
            signals.close()
            audio.release()
            withContext(NonCancellable) {
                ledger.finish(id, transcript.lines, elapsed())
                ledger.drain()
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

    private suspend fun reconnect() {
        call.update { it.copy(live = false) }
        audio.interrupt()
        socket?.cancel()
        socket = null
        check(++attempts <= 3 && (!seeded || handle.isNotEmpty()))
        delay(400L * attempts)
        val next = call.api.session(id, "rotate")
        check(next.text("voiceSessionId") == id)
        lease = next
        reload = false
        open()
    }

    private suspend fun connectAndListen() = coroutineScope {
        open()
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
                            if (reload && activeTools == 0 && pending.isEmpty()) rotate = true
                        }
                        if (frame.has("goAway")) rotate = true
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
                null -> Unit
            }
            if (rotate) {
                reconnect()
                deadline = elapsed() + 20000
            }
            while (call.state.value.live && pending.isNotEmpty()) {
                if (socket?.send(pending.first()) != true) break
                pending.removeFirst()
            }
        }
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
        }
    }

    private fun dispatch(scope: CoroutineScope, function: JSONObject) {
        val name = function.text("name")
        val key = function.id.ifEmpty { name }
        val args = function.obj("args")
        val declared = lease.rows("functionDeclarations").any { it.text("name") == name }
        val allowed = declared && (key in invoked || invoked.size < config.obj("limits").optInt("maxToolCalls"))
        if (allowed) invoked.add(key)
        scope.launch {
            var catalog: JSONObject? = null
            val result = try {
                check(allowed && key.isNotBlank())
                if (name == "pa_send") {
                    val text = args.getString("text").trim()
                    check(text.isNotEmpty())
                    val sent = call.api.session(id, "pa-send", JSONObject().put("text", text), key)
                    scope.launch { awaitReply(sent.getString("messageId")) }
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

    private suspend fun awaitReply(message: String) {
        repeat(100) {
            delay(3000)
            try {
                val replies = call.api.session(id, "replies?after=${segment(message)}", null).rows("replies")
                for (reply in replies) if (reply.text("text").isNotEmpty()) signals.send(Signal.Reply(reply.getString("text")))
                if (replies.isNotEmpty()) return
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { /* Retry the entitled read while the call remains live. */ }
        }
    }
}
