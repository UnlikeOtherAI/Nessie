package works.nessie.chat

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** Only the arguments to a pure, bundled function cross the bridge. No route
 * credentials, server requests or UI are handled by the renderer. */
internal class ClientRenderer(private val send: (Map<String, String>) -> Unit) {
    private data class Render(val owner: String, val result: CompletableDeferred<String>)
    private val pending = ConcurrentHashMap<String, Render>()

    suspend fun render(owner: String, options: Map<String, String>, active: () -> Boolean): String {
        val id = UUID.randomUUID().toString()
        val request = Render(owner, CompletableDeferred())
        pending[id] = request
        try {
            if (!active()) throw kotlinx.coroutines.CancellationException()
            send(mapOf("id" to id, "action" to options.getValue("action"), "args" to options.getValue("args")))
            return withTimeoutOrNull(15_000) { request.result.await() } ?: throw PageFailure("RENDER_TIMEOUT")
        } finally {
            pending.remove(id)
        }
    }

    fun reply(id: String, json: String) { pending.remove(id)?.result?.complete(json) }
    fun retire(owner: String) {
        for (request in pending.values) if (request.owner == owner) request.result.cancel()
    }
}
