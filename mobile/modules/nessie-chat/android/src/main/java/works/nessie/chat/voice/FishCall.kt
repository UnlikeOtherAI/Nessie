package works.nessie.chat

import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.util.UUID

internal const val FISH_TRANSPORT = "fish-websocket"
private const val FISH_SOCKET = "https://api.fish.audio/v1/duplex/converse"

/** `FISH_LIVE_VOICES` in `packages/schemas/src/voice.ts`. */
private val FISH_VOICES = mapOf(
    "Clara" to "1c8ce946e6c847e6a3b32a88cce2a1e4", "Nora" to "ea43bb2019214265a675f69fe4bcc14e",
    "Owen" to "a47bfeff3bc1493cb92a04c8fe4eb762", "Marco" to "b905eff67d954eb7bbe0754e6e62b3ea",
    "Milo" to "f022291776c7474eb71403c454142ba6", "Jonah" to "c2bc3b0c9c7943f3a49e5b7cdb730792",
    "Harper" to "95df3b76803249da8b36795a55e9a535", "Patricia" to "c4e84d4cd97b4153bcd78560460f1c61",
    "Maddie" to "90f9c20fa030430c85ddf3b6608ed1ad", "Ethan" to "283c705d24334216964ff9ec67c6b987",
    "Tyler" to "6b352181d9064977b3ec46de5cf01b39", "Brianna" to "d50f7dccfb994c238f639be665dc325b",
)

/**
 * Fish Audio's live voice (`fish-live-transport.ts`): sound both ways on one socket, the words of each turn, and
 * the replies Nessie asks it to say. Each finished turn is handed to the agent's ordinary run and its answer is
 * read back. The one-call credential travels as the socket's subprotocol and nowhere else.
 */
internal class FishCall(
    private val call: AgentCall, private val config: JSONObject, private val audio: VoiceAudio,
    private val client: OkHttpClient, private val transcript: CallTranscript,
    private val elapsed: () -> Long, private val turnEnded: () -> Unit,
) {
    private sealed interface Signal {
        /** `null` when the socket is gone or said something this app does not read. */
        class Frame(val data: Map<*, *>?) : Signal
        class Reply(val text: String) : Signal
    }

    private val signals = Channel<Signal>(512)
    private var hearing = ""

    suspend fun run() {
        val socket = open()
        try {
            coroutineScope {
                checkNotNull(withTimeoutOrNull(15_000) { while (next().type() != "session.started") Unit })
                call.update { it.copy(live = true, startedAt = it.startedAt ?: System.currentTimeMillis()) }
                audio.start(this) { bytes ->
                    if (socket.queueSize() < VoiceMsgPack.MAX_FRAME) {
                        send(socket, mapOf("type" to "audio", "data" to bytes))
                    }
                }
                while (isActive) {
                    when (val signal = signals.receive()) {
                        is Signal.Reply -> speak(socket, signal.text)
                        is Signal.Frame -> handle(this, checkNotNull(signal.data) { "Voice connection ended" })
                    }
                }
            }
        } finally {
            socket.cancel()
            signals.close()
        }
    }

    /** The next frame while the call is still starting, where only Fish can be speaking. */
    private suspend fun next(): Map<*, *> {
        val frame = checkNotNull((signals.receive() as? Signal.Frame)?.data) { "Voice connection refused" }
        check(frame.type() != "error") { "Voice connection refused" }
        return frame
    }

    private fun Map<*, *>.type() = this["type"] as? String

    private fun open(): WebSocket {
        val token = config.text("accessToken")
        require(Regex("ek-fish-[A-Za-z0-9_-]+").matches(token))
        val start = mutableMapOf<String, Any>(
            "type" to "session.start",
            "audio" to mapOf("encoding" to "pcm_s16le", "sample_rate" to 16000, "output_sample_rate" to 24000),
            "turns" to mapOf("interim" to true),
        )
        FISH_VOICES[config.text("voiceName")]?.let { start["voice"] = mapOf("reference_id" to it) }
        val request = Request.Builder().url(FISH_SOCKET).header("Sec-WebSocket-Protocol", "bearer, $token").build()
        return client.newWebSocket(request, object : WebSocketListener() {
            private fun offer(ws: WebSocket, frame: Map<*, *>?) {
                if (!signals.trySend(Signal.Frame(frame)).isSuccess) ws.cancel()
            }
            override fun onOpen(webSocket: WebSocket, response: Response) = send(webSocket, start)
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) =
                offer(webSocket, runCatching { VoiceMsgPack.decode(bytes.toByteArray()) as? Map<*, *> }.getOrNull())
            override fun onMessage(webSocket: WebSocket, text: String) = offer(webSocket, null)
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = offer(webSocket, null)
            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                offer(webSocket, null)
            }
        })
    }

    private fun send(socket: WebSocket, frame: Map<String, Any>) {
        socket.send(VoiceMsgPack.encode(frame).toByteString())
    }

    /** Has Fish say an answer. 1,024 code points fit in one bounded frame whatever the language. */
    private fun speak(socket: WebSocket, text: String) {
        val reply = UUID.randomUUID().toString()
        val points = text.codePoints().toArray()
        for (start in points.indices step 1024) {
            val end = minOf(points.size, start + 1024)
            send(socket, mapOf("type" to "reply.text", "reply_id" to reply,
                "text" to String(points, start, end - start), "last" to (end == points.size)))
        }
    }

    private fun handle(scope: CoroutineScope, frame: Map<*, *>) {
        when (frame.type()) {
            "audio" -> {
                val pcm = frame["data"] as? ByteArray
                check(pcm != null && pcm.size % 2 == 0) { "Voice connection ended" }
                audio.play(pcm)
            }
            "turn.interim" -> (frame["text"] as? String)?.let { hearing = it; show() }
            "turn.committed" -> committed(scope, frame)
            "reply.started" -> call.update { if (it.held || it.ending) it else it.copy(speaking = true) }
            "reply.interrupted" -> audio.interrupt()
            "reply.done" -> {
                (frame["heard_text"] as? String)?.takeIf { it.isNotBlank() }?.let { said("assistant", it) }
                call.update { it.finishTurn() }
            }
            "error" -> error("Voice connection ended")
        }
    }

    private fun committed(scope: CoroutineScope, frame: Map<*, *>) {
        val turn = frame["turn_id"] as? String ?: return
        val text = (frame["text"] as? String)?.trim().orEmpty()
        if (frame["kind"] != "turn" || text.isEmpty()) return
        hearing = ""
        said("user", text)
        // A turn that cannot be delivered ends the call, as on the web.
        scope.launch {
            val id = config.getString("voiceSessionId")
            val sent = call.api.session(id, "pa-send", JSONObject().put("text", text), "$id:$turn")
            call.api.awaitReply(id, sent.getString("messageId")) { signals.send(Signal.Reply(it)) }
        }
    }

    private fun said(role: String, text: String) {
        transcript.append(role, text.trim().take(4000), elapsed())
        transcript.turnComplete()
        show()
        turnEnded()
    }

    private fun show() {
        val heard = hearing.trim()
        val pending = if (heard.isEmpty()) emptyList() else listOf(CallLine(true, heard))
        call.update { it.copy(lines = transcript.recent(50) + pending) }
    }
}
