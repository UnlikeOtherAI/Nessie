package works.nessie.chat

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONException
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** A page made elsewhere could not be read. */
internal class DrawingFailure : Exception("DRAWING_UNAVAILABLE")

/**
 * Pages made elsewhere (a wireframe, an HTML file) are read by the app's JavaScript, which already holds the wireframe
 * engine: one request goes out and one answer comes back, and `NessieDrawnPage` draws it. Nothing in such a page is
 * run. `mobile/src/core/services/drawing/service.ts` is the other half.
 */
internal object DrawingReader {
    /** Hands one request to JavaScript. The module sets it while it is alive. */
    @Volatile var send: ((Map<String, String>) -> Unit)? = null

    private val connected = MutableStateFlow(false)
    private val waiting = ConcurrentHashMap<String, CompletableDeferred<String>>()

    fun connect(value: Boolean) {
        connected.value = value
        if (value) return
        val pending = waiting.values.toList()
        waiting.clear()
        pending.forEach { it.complete("{}") }
    }

    fun receive(id: String, json: String) {
        waiting.remove(id)?.complete(json)
    }

    /** Null when there is nothing to answer about. A page that could not be read throws [DrawingFailure]. */
    suspend fun <T : Any> ask(request: JSONObject, read: (JSONObject) -> T): T? =
        exchange(request.toString()) { (it as? JSONObject)?.let(read) }

    /** The same for a request its caller has written out, and for an answer that may be a list. */
    suspend fun <T : Any> exchange(request: String, read: (Any) -> T?): T? {
        // A screen that a notification opens may be here before JavaScript is.
        withTimeoutOrNull(10_000) { connected.first { it } } ?: throw DrawingFailure()
        val out = send ?: throw DrawingFailure()
        val id = UUID.randomUUID().toString()
        val answer = CompletableDeferred<String>()
        waiting[id] = answer
        val json = try {
            out(mapOf("id" to id, "request" to request))
            withTimeoutOrNull(60_000) { answer.await() }
        } finally {
            waiting.remove(id)
        }
        if (json == null || json == "{}") throw DrawingFailure()
        return withContext(Dispatchers.Default) {
            try {
                JSONObject(json).opt("value")?.takeUnless { it == JSONObject.NULL }?.let(read)
            } catch (_: JSONException) {
                throw DrawingFailure()
            }
        }
    }

    /** The screen is gone, and with it what JavaScript kept for it. */
    fun leave(screen: String) {
        if (!connected.value) return
        val request = JSONObject().put("screen", screen).put("action", "leave")
        send?.invoke(mapOf("id" to UUID.randomUUID().toString(), "request" to request.toString()))
    }
}
