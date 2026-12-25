package works.nessie.chat

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.*
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject

private val changes = setOf(
    "comms.updated", "comms.contacts.updated", "comms.outbox.updated", "agent.updated",
    "message.new", "message.updated", "message.deleted", "message.disclosure.changed",
    "task.updated", "task.activity", "board.updated", "directory.updated",
    "table.changed", "dashboard.updated", "alert.created", "alert.read", "thread.read",
)
/** A coding session changed. Only Dev's notice listens, and it reads the change's status, never content. */
internal const val SESSION_CHANGED = "executor.session.changed"

/** The person's own scopes, and the dashboard on screen: its changes are announced to nobody else. */
internal fun inboxScopes(route: PageRoute, dashboard: String? = null): JSONArray {
    val scopes = JSONArray()
        .put(JSONObject().put("kind", "organization").put("organizationId", route.organization))
        .put(JSONObject().put("kind", "team").put("organizationId", route.organization).put("teamId", route.team))
        .put(JSONObject().put("kind", "user").put("organizationId", route.organization).put("userId", route.user))
    if (dashboard != null) scopes.put(JSONObject().put("kind", "dashboard").put("dashboardId", dashboard))
    return scopes
}

/**
 * Events only invalidate. Never display a socket payload or derive permissions from it.
 * [SESSION_CHANGED] is the one event passed on with its data.
 */
internal suspend fun listenForInboxActivity(
    client: OkHttpClient, request: Request, scopes: JSONArray, route: PageRoute,
    register: (WebSocket, Boolean) -> Unit, receive: (PageEvent) -> Unit,
) {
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
            val eventName = item.text("event")
            if (type == "event" && eventName == SESSION_CHANGED) {
                item.optJSONObject("data")?.let { receive(PageEvent(eventName, "", it.toString())) }
            } else if (type == "subscribed" || (type == "event" && eventName in changes)) {
                PageReadCache.noteMutation(route.generation)
                NativeReadCache.shared.noteMutation(route.generation)
                receive(PageEvent(if (type == "event") eventName else type, "", ""))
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
