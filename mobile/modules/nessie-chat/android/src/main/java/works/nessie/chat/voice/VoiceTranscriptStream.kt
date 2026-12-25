package works.nessie.chat

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

private const val VOICE_HAND_OFF_LIMIT = 180_000L

/** Why the agent's own run did not answer. The model tells the person so in their language. */
internal class VoiceHandOffFailure(detail: String) : Exception(detail.ifBlank { VOICE_HAND_OFF_FAILED })

internal const val VOICE_HAND_OFF_FAILED = "That request could not be completed."

/**
 * Sends a call's words to Nessie as each turn ends (`voice-stream-socket.ts`), so that a killed app loses at most
 * the turn being spoken. Batches are numbered and acknowledged; the unacknowledged ones are sent again when the
 * socket comes back. Nessie ends the record of a call whose socket closes, so it stays open until the call ends.
 * An OpenAI call also hands work to the agent and reports its seconds here, so for one [open] keeps the socket up
 * from the start.
 */
internal class VoiceTranscriptStream(private val api: VoiceApi, private val session: String) {
    private class Batch(val frame: String, val end: Int)

    private val client = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .pingInterval(15, TimeUnit.SECONDS).build()
    private val unacknowledged = sortedMapOf<Int, Batch>()
    private val completion = CompletableDeferred<Unit>()
    private var socket: WebSocket? = null
    private var ready = false
    private var number = 0
    private var sent = 0
    private var opening = false
    private var keepOpen = false
    private val handOffs = mutableMapOf<String, CompletableDeferred<String>>()
    /** What waits for the socket besides the batches: requests to the agent, and the call's seconds so far. */
    private val waiting = mutableListOf<String>()
    private var usageSequence = 0

    /** How many of the call's lines Nessie has said it holds. */
    var accepted = 0
        @Synchronized get
        private set

    val batched: Boolean
        @Synchronized get() = number > 0
    val complete: Boolean get() = completion.isCompleted

    /** Queues the lines finished since the last batch and sends what is waiting. */
    suspend fun send(lines: JSONArray) {
        queue(lines, final = false, duration = 0, endedFor = null)
        connect()
    }

    /** The last batch; waits briefly for Nessie to say the record is whole. */
    suspend fun finish(lines: JSONArray, duration: Long, endedFor: String?) {
        if (!batched) return
        queue(lines, final = true, duration, endedFor)
        connect()
        withTimeoutOrNull(3000) { completion.await() }
    }

    /** Opens the socket now and brings a lost one back, for as long as [scope] runs. */
    fun open(scope: CoroutineScope) {
        synchronized(this) { keepOpen = true }
        scope.launch {
            while (isActive) {
                connect()
                delay(1000)
            }
        }
    }

    /** Has the agent's own run answer what OpenAI handed over, and gives back its words. */
    suspend fun handOff(id: String, offset: Long): String {
        val answer = CompletableDeferred<String>()
        synchronized(this) {
            handOffs[id] = answer
            post(JSONObject().put("type", "delegation.request").put("delegationId", id).put("offsetMs", offset))
        }
        try {
            return withTimeoutOrNull(VOICE_HAND_OFF_LIMIT) { answer.await() }
                ?: throw VoiceHandOffFailure("Delegation timed out waiting for Nessie.")
        } finally {
            synchronized(this) { handOffs.remove(id) }
        }
    }

    @Synchronized fun report(usage: OpenAiEvent.Usage, ledger: String, model: String) {
        val frame = JSONObject().put("type", "usage.report").put("sequence", ++usageSequence)
            .put("ledgerSessionId", ledger).put("model", model)
        usage.seconds?.let { frame.put("seconds", it) }
        usage.standby?.let { frame.put("standbySeconds", it) }
        post(frame)
    }

    /** The call is over: nothing more follows the last batch. */
    @Synchronized fun end(duration: Long) {
        keepOpen = false
        if (ready) socket?.send(JSONObject().put("type", "call.end").put("durationMs", duration).toString())
    }

    private fun post(frame: JSONObject) {
        val live = socket
        if (ready && live != null) live.send(frame.toString()) else waiting.add(frame.toString())
    }

    fun close() {
        synchronized(this) { socket.also { socket = null } }?.close(1000, null)
    }

    @Synchronized private fun queue(lines: JSONArray, final: Boolean, duration: Long, endedFor: String?) {
        var start = sent
        while (start < lines.length() || final) {
            val end = minOf(lines.length(), start + 100)
            val fragments = JSONArray()
            for (index in start until end) {
                val line = lines.getJSONObject(index)
                val at = line.optLong("atMs")
                fragments.put(JSONObject().put("speaker", line.text("speaker")).put("text", line.text("text"))
                    .put("startMs", at).put("endMs", at))
            }
            val last = final && end == lines.length()
            val frame = JSONObject().put("type", "transcript.batch").put("batchNumber", ++number)
                .put("lines", fragments)
            if (last) frame.put("final", true).put("durationMs", duration).put("endedFor", endedFor)
            val batch = Batch(frame.toString(), end)
            unacknowledged[number] = batch
            if (ready) socket?.send(batch.frame)
            sent = end
            start = end
            if (last || (!final && start >= lines.length())) break
        }
    }

    private suspend fun connect() {
        synchronized(this) {
            if (socket != null || opening || (!keepOpen && unacknowledged.isEmpty())) return
            opening = true
        }
        try {
            val request = api.streamRequest(session)
            synchronized(this) { socket = client.newWebSocket(request, listener) }
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The next turn tries again; what is unsent is still in the call's own record.
        } finally {
            synchronized(this) { opening = false }
        }
    }

    @Synchronized private fun acknowledge(upTo: Int) {
        val held = unacknowledged.filterKeys { it <= upTo }
        held.values.maxOfOrNull { it.end }?.let { accepted = maxOf(accepted, it) }
        held.keys.toList().forEach { unacknowledged.remove(it) }
    }

    private fun handOff(frame: JSONObject) = synchronized(this) { handOffs[frame.text("delegationId")] }

    private val listener = object : WebSocketListener() {
        override fun onMessage(webSocket: WebSocket, text: String) {
            val frame = runCatching { JSONObject(text) }.getOrNull() ?: return
            when (frame.text("type")) {
                "ready" -> {
                    acknowledge(frame.optInt("lastTranscriptBatch"))
                    synchronized(this@VoiceTranscriptStream) {
                        ready = true
                        unacknowledged.values.forEach { webSocket.send(it.frame) }
                        waiting.forEach { webSocket.send(it) }
                        waiting.clear()
                    }
                }
                "transcript.ack" -> {
                    acknowledge(frame.optInt("batchNumber"))
                    if (frame.optBoolean("complete")) completion.complete(Unit)
                }
                "delegation.result" -> handOff(frame)?.complete(frame.text("content"))
                "delegation.status" -> if (frame.text("status") == "failed") {
                    handOff(frame)?.completeExceptionally(VoiceHandOffFailure(frame.text("detail")))
                }
            }
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
            lost(webSocket)
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = lost(webSocket)
    }

    @Synchronized private fun lost(webSocket: WebSocket) {
        if (socket !== webSocket) return
        socket = null
        ready = false
    }
}
