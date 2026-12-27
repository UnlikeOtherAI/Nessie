package works.nessie.chat

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Pure-OkHttp WebSocket bridge for JS `ActivityFeed` on Android.
 *
 * React Native's built-in `WebSocketModule` invokes `ForwardingCookieHandler` ->
 * `android.webkit.CookieManager.getInstance()`, which permanently maps Chromium
 * (`TrichromeLibrary.apk` + `partition_alloc`, ~15–25 MB PSS) into the main process.
 * Routing the token-authenticated activity socket through `NessieChatModule`'s
 * OkHttp client keeps Chromium completely out of the main process.
 */
internal class ActivitySocketBridge(
    private val client: () -> OkHttpClient,
    private val emit: (Map<String, Any>) -> Unit,
) {
    private val sockets = ConcurrentHashMap<String, WebSocket>()

    fun open(id: String, url: String) {
        close(id)
        val request = runCatching { Request.Builder().url(url).build() }.getOrNull()
        if (request == null) {
            emit(mapOf("id" to id, "type" to "close"))
            return
        }
        val closed = AtomicBoolean(false)
        fun notifyClosed(ws: WebSocket) {
            sockets.remove(id, ws)
            if (closed.compareAndSet(false, true)) {
                emit(mapOf("id" to id, "type" to "close"))
            }
        }
        val socket = client().newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                if (!closed.get() && sockets[id] === webSocket) {
                    emit(mapOf("id" to id, "type" to "open"))
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (!closed.get() && sockets[id] === webSocket) {
                    emit(mapOf("id" to id, "type" to "message", "data" to text))
                }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                notifyClosed(webSocket)
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                notifyClosed(webSocket)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                notifyClosed(webSocket)
            }
        })
        sockets[id] = socket
    }

    fun send(id: String, data: String) {
        sockets[id]?.send(data)
    }

    fun close(id: String) {
        sockets.remove(id)?.close(1000, null)
    }

    fun closeAll() {
        val ids = sockets.keys.toList()
        for (id in ids) close(id)
    }
}
