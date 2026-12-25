package works.nessie.chat

import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.*
import org.json.JSONObject

/** The live canvas sockets, so a controller's gesture goes out on the connection its picture came in on. */
internal object BrowserCanvasSockets {
    private val open = ConcurrentHashMap<Pair<String, String>, WebSocket>()

    /** False when the gesture could not be handed to a live connection; it is never replayed. */
    fun send(owner: String, path: String, input: JSONObject): Boolean =
        open[owner to path]?.send(JSONObject().put("type", "input").put("input", input).toString()) == true

    fun add(owner: String, path: String, socket: WebSocket) { open[owner to path] = socket }
    fun remove(owner: String, path: String, socket: WebSocket) { open.remove(owner to path, socket) }
}

/** Frames of one cloud browser until the socket ends; the final event carries the close code. */
internal suspend fun listenForBrowserCanvas(
    client: OkHttpClient, request: Request, route: PageRoute, path: String,
    register: (WebSocket, Boolean) -> Unit, receive: (PageEvent) -> Unit,
) {
    val ended = CompletableDeferred<Int>()
    val socket = client.newWebSocket(request, object : WebSocketListener() {
        override fun onMessage(webSocket: WebSocket, text: String) = receive(PageEvent("frame", "", text))
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(1000, null)
            ended.complete(code)
        }
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            ended.complete(response?.code ?: 0)
        }
    })
    register(socket, true)
    BrowserCanvasSockets.add(route.owner, path, socket)
    try {
        while (true) {
            val code = withTimeoutOrNull(30_000L) { ended.await() } ?: continue
            if (code == 401) throw PageFailure("HTTP_401")
            receive(PageEvent("closed", "", code.toString()))
            return
        }
    } finally {
        BrowserCanvasSockets.remove(route.owner, path, socket)
        register(socket, false)
        socket.cancel()
    }
}
