package works.nessie.chat

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/** The callback belongs only to the requesting screen. Rotation of its grant does not end consent. */
internal object PageConsent {
    private class Pending(val state: String, val result: CompletableDeferred<String?> = CompletableDeferred())
    private val pending = ConcurrentHashMap<String, Pending>()

    suspend fun request(session: PageSession, url: String, state: String): String? {
        val owner = session.route.owner
        val current = Pending(state)
        check(pending.putIfAbsent(owner, current) == null)
        return try {
            check(session.active())
            session.emit("connector-consent", JSONObject().put("authorizeUrl", url).put("state", state).toString())
            val result = withTimeoutOrNull(10 * 60_000L) { current.result.await() ?: "" }
                ?: throw PageFailure("CONSENT_TIMEOUT")
            check(session.active())
            result.ifEmpty { null }
        } finally {
            pending.remove(owner, current)
        }
    }

    fun finish(owner: String, state: String, kind: String, url: String) {
        val request = pending[owner]?.takeIf { it.state == state } ?: return
        when (kind) {
            "callback" -> request.result.complete(url)
            "cancelled" -> request.result.complete(null)
            else -> request.result.completeExceptionally(PageFailure("CONSENT_FAILED"))
        }
    }

    fun retire(owner: String) { pending.remove(owner)?.result?.cancel() }
}
