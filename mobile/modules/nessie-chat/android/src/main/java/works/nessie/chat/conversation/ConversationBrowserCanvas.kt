package works.nessie.chat

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import androidx.compose.foundation.Image
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

internal data class BrowserTab(val id: String, val title: String)

/**
 * The remote browser's moving picture and the one way a gesture reaches it: Nessie streams frames over its own
 * socket and forwards a controller's closed set of gestures. While the socket is down a screenshot stands in,
 * as a picture only, and a gesture that could not be confirmed is never replayed.
 */
internal class BrowserCanvas(
    private val session: PageSession, val browser: String,
    /** The miniature's socket: the server refuses every gesture on it and never renews a claim from it. */
    private val watch: Boolean = false,
) {
    private val path = "/api/v1/executors/browser-sessions/${segment(browser)}"
    var picture by mutableStateOf<Bitmap?>(null)
        private set
    var pageUrl by mutableStateOf("")
        private set
    var tabs by mutableStateOf(emptyList<BrowserTab>())
        private set
    var viewport by mutableStateOf(Offset.Zero)
        private set
    var connected by mutableStateOf(false)
        private set
    var inputStopped by mutableStateOf(false)
        private set
    var pictureFailed by mutableStateOf(false)
        private set
    /** A new value opens a fresh socket. */
    var attempt by mutableIntStateOf(0)
        private set

    fun reconnect() {
        inputStopped = false
        attempt++
    }

    fun send(input: JSONObject) {
        if (!connected || !BrowserCanvasSockets.send(session.route.owner, "$path/canvas", input)) inputStopped = true
    }

    /** Holds the socket open while the screen shows a live session; it ends with the caller's coroutine. */
    suspend fun run(closed: suspend () -> Unit) {
        try {
            while (session.active()) {
                var code = 0
                val opened = succeeded {
                    session.browserCanvas(if (watch) "$path/canvas?watch=1" else "$path/canvas") { name, data ->
                        if (name == "frame") frame(data) else code = data.toIntOrNull() ?: 0
                    }
                }
                if (!opened) code = 0
                connected = false
                tabs = emptyList()
                // Anything but a clean close may have lost a gesture: the person resumes on a fresh connection.
                if (code != 1000) inputStopped = true
                preview()
                closed()
                // Refused: access or the control lease changed, and only the person's own retry asks again.
                if (code == 4003) return
                delay(2000)
            }
        } finally {
            picture = null
        }
    }

    private suspend fun preview() {
        pictureFailed = !succeeded { picture = decode(session.get("$path/screenshot").text("imageDataUrl")) }
    }

    private fun frame(data: String) {
        // A frame that does not parse is skipped; the next one replaces it.
        val frame = runCatching { JSONObject(data) }.getOrNull() ?: return
        if (frame.text("type") != "frame") return
        picture = decode(frame.text("imageDataUrl")) ?: return
        pictureFailed = false
        pageUrl = frame.text("pageUrl")
        val size = frame.obj("viewport")
        if (size.optInt("width") > 0 && size.optInt("height") > 0) {
            viewport = Offset(size.optInt("width").toFloat(), size.optInt("height").toFloat())
        }
        tabs = frame.rows("tabs").map { BrowserTab(it.id, it.text("title")) }
        connected = true
    }

    private fun decode(dataUrl: String): Bitmap? {
        val comma = dataUrl.indexOf(',')
        if (comma < 0) return null
        val bytes = runCatching { Base64.decode(dataUrl.substring(comma + 1), Base64.DEFAULT) }.getOrNull() ?: return null
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
    }
}

/** Runs a browser call; a failure is reported as false and each caller shows it. */
internal suspend fun succeeded(run: suspend () -> Unit): Boolean = try {
    run()
    true
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    false
}

/**
 * The page as a surface a controller can use: a tap clicks where it lands and a drag scrolls. Everyone else gets
 * the same picture with no gestures on it at all.
 */
@Composable
internal fun BrowserSurface(session: PageSession, canvas: BrowserCanvas, canDrive: Boolean) {
    val copy = session.copy
    val picture = canvas.picture
    if (picture == null) {
        if (canvas.pictureFailed) {
            NessieText(copy("The remote preview could not be refreshed. Try again in a moment."),
                color = NessieColorRole.InkMuted)
        } else NessieSpinner(label = copy("Preparing the remote preview…"))
        return
    }
    val remote = canvas.viewport.takeIf { it != Offset.Zero }
        ?: Offset(picture.width.toFloat(), picture.height.toFloat())
    var gestures: Modifier = Modifier
    if (canDrive) {
        gestures = Modifier
            .pointerInput(remote) {
                detectTapGestures { at ->
                    val point = at * (remote.x / size.width)
                    canvas.send(cardJson("type" to "click", "x" to point.x.toDouble(), "y" to point.y.toDouble()))
                }
            }
            .pointerInput(remote) {
                var travelled = Offset.Zero
                detectDragGestures(onDragStart = { travelled = Offset.Zero }) { change, amount ->
                    change.consume()
                    travelled += amount
                    // A scroll is sent in steps: one for every few points the finger travels.
                    if (travelled.getDistance() >= 24.dp.toPx()) {
                        val scale = remote.x / size.width
                        val point = change.position * scale
                        canvas.send(cardJson("type" to "scroll", "x" to point.x.toDouble(), "y" to point.y.toDouble(),
                            "deltaX" to (-travelled.x * scale).toDouble(),
                            "deltaY" to (-travelled.y * scale).toDouble()))
                        travelled = Offset.Zero
                    }
                }
            }
    }
    Image(
        picture.asImageBitmap(), copy("Current remote browser screen"),
        Modifier.fillMaxWidth().aspectRatio(picture.width.toFloat() / picture.height).then(gestures),
        contentScale = ContentScale.Fit,
    )
}
