package works.nessie.chat

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.*
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject

private val changes = setOf(
    "comms.updated", "comms.contacts.updated", "comms.outbox.updated", "message.created", "message.updated",
)

/** Events only invalidate. Never display a socket payload or derive permissions from it. */
internal suspend fun listenForInboxActivity(
    client: OkHttpClient, request: Request, route: PageRoute, register: (WebSocket, Boolean) -> Unit,
    receive: (PageEvent) -> Unit,
) {
    val scopes = JSONArray()
        .put(JSONObject().put("kind", "organization").put("organizationId", route.organization))
        .put(JSONObject().put("kind", "user").put("organizationId", route.organization).put("userId", route.user))
    val subscription = JSONObject().put("type", "set_subscriptions").put("scopes", scopes).toString()
    val disconnected = CompletableDeferred<Int>()
    val socket = client.newWebSocket(request, object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            webSocket.send(subscription)
        }
        override fun onMessage(webSocket: WebSocket, bytes: ByteString) = onMessage(webSocket, bytes.utf8())
        override fun onMessage(webSocket: WebSocket, text: String) {
            val item = runCatching { JSONObject(text) }.getOrNull() ?: return
            val type = item.text("type")
            if (type == "subscribed" || (type == "event" && item.text("event") in changes)) {
                receive(PageEvent(type, "", ""))
            }
        }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
            disconnected.complete(code)
        }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            disconnected.complete(response?.code ?: 0)
        }
    })
    register(socket, true)
    try {
        while (true) {
            val code = withTimeoutOrNull(30_000L) { disconnected.await() }
            if (code == 401) throw PageFailure("HTTP_401")
            if (code != null || !socket.send("""{"type":"ping"}""")) return
        }
    } finally {
        register(socket, false)
        socket.cancel()
    }
}
