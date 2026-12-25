package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.ImageBitmap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.io.File
import java.util.UUID

/** The largest file that is drawn, and the largest one a page may use, as on the web. */
internal const val WEB_FILE_LIMIT = 8L * 1024 * 1024

/** Names a file of the space where a page names a picture. */
private const val WEB_FILE = "nessie-file:"

/** Names one of Nessie's own stock pictures there. */
private const val WEB_STOCK = "nessie-stock:"

/** What an HTML file is drawn from. A change to any of it draws the page again. */
internal data class DocsWebRequest(
    val source: String, val width: Float, val height: Float,
    /** How much larger than usual this person has their letters. */
    val scale: Float,
    /** Asks again after a failure. */
    val attempt: Int,
    /** Somebody is writing the page and this is how far they are. */
    val isDraft: Boolean = false,
)

private class DocsWebDrawing(
    /** Files whose words are needed before there is anything to draw. */
    val wants: List<String>,
    val document: NessieDrawnDocument?,
    val complete: Boolean,
    val blank: Boolean,
) {
    companion object {
        fun of(value: JSONObject) = DocsWebDrawing(
            value.strings("wants"), value.optJSONObject("document")?.let { NessieDrawnDocument.read(it) },
            value.optBoolean("complete", true), value.optBoolean("blank"),
        )
    }
}

private class DocsWebTurn(val document: NessieDrawnDocument?, val reach: String?, val page: String?) {
    companion object {
        fun of(value: JSONObject) = DocsWebTurn(
            value.optJSONObject("document")?.let { NessieDrawnDocument.read(it) },
            value.opt("reach") as? String, value.opt("page") as? String,
        )
    }
}

/**
 * An HTML file on screen. The app's JavaScript reads the markup; this half fetches what the page uses from its own
 * space, with this person's own access, and Nessie's stock pictures from the installed web app. Nothing else is
 * fetched, whatever the page names.
 */
internal class DocsWebPlayer(private val session: PageSession, private val cache: File) {
    var document by mutableStateOf<NessieDrawnDocument?>(null)
        private set
    var pictures by mutableStateOf(emptyMap<String, ImageBitmap>())
        private set
    var reach by mutableStateOf<NessieDrawnReach?>(null)
        private set

    /** False when the page is longer than what is drawn. */
    var isWhole by mutableStateOf(true)
        private set

    /** Nothing stands on the page yet. */
    var isBlank by mutableStateOf(false)
        private set
    var failed by mutableStateOf(false)
        private set

    private val screen = UUID.randomUUID().toString()
    private var files = emptyMap<String, DocsPage>()

    /** Pictures by the page and the version they are of, or by the address that holds them. */
    private val loaded = mutableMapOf<String, ImageBitmap>()

    /** One at a time: a page that is being written is drawn as often as it can be. */
    suspend fun draw(wanted: DocsWebRequest, page: DocsPage) {
        // What is beside the page does not change while it is written.
        if (!wanted.isDraft || files.isEmpty()) findFiles(page)
        try {
            var view = DrawingReader.ask(opening(wanted, page), DocsWebDrawing::of)
            while (view != null && view.wants.isNotEmpty()) {
                val texts = words(view.wants)
                view = DrawingReader.ask(request("giveTexts").put("texts", texts), DocsWebDrawing::of)
            }
            // A page that is written anew begins with nothing: the one before it stays until there is something to see.
            if (wanted.isDraft && view?.blank == true && document != null && !isBlank) return
            val next = view?.document
            failed = next == null
            if (next == null) return
            isWhole = view?.complete != false
            isBlank = view?.blank == true
            show(next)
            loadPictures(next)
            // One new layout for all of them, over whatever has been unfolded meanwhile.
            document?.let(::show)
        } catch (_: DrawingFailure) {
            failed = true
        }
    }

    /** Answers the page of the space that a link leads to. */
    suspend fun act(name: String): String? {
        val found = try {
            DrawingReader.ask(request("act").put("name", name), DocsWebTurn::of)
        } catch (_: DrawingFailure) {
            null
        }
        found?.document?.let(::show)
        found?.reach?.let { reach = NessieDrawnReach(it, (reach?.turn ?: 0) + 1) }
        return found?.page
    }

    /** The drawing leaves the screen: the next one starts at its top. */
    fun rest() {
        reach = null
    }

    fun leave() = DrawingReader.leave(screen)

    private fun request(action: String) = JSONObject().put("screen", screen).put("action", action)

    private fun opening(wanted: DocsWebRequest, page: DocsPage): JSONObject {
        val listed = JSONArray()
        files.values.forEach { file ->
            listed.put(JSONObject().put("id", file.id).put("title", file.title).put("file", file.kind == "file")
                .put("version", file.shown?.file?.key.orEmpty()).putOpt("parent", file.parentId.ifEmpty { null }))
        }
        return request("openHtml").put("source", wanted.source).put("id", page.id).put("files", listed)
            .put("width", wanted.width.toDouble()).put("height", wanted.height.toDouble())
            .put("scale", wanted.scale.toDouble())
    }

    private fun show(next: NessieDrawnDocument) {
        document = next
        val known = next.pictures.mapNotNull { name -> loaded[key(name)]?.let { name to it } }.toMap()
        if (known != pictures) pictures = known
    }

    // Files of the space

    private suspend fun findFiles(page: DocsPage) {
        try {
            files = DocsApi.pages(session, page.spaceId).associateBy { it.id }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            // Somebody the one file was shared with cannot list its space. The page is drawn without its neighbours.
            Log.w("NessieDocs", "the files beside this one were not read", error)
        }
        files = files + (page.id to page)
    }

    private suspend fun bytes(id: String): ByteArray? {
        val page = files[id] ?: return null
        val version = page.shown ?: return null
        if ((page.sizeBytes.toLongOrNull() ?: 0) > WEB_FILE_LIMIT) return null
        return try {
            DocsApi.bytes(session, page, version, cache)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            null
        }
    }

    /** The words of stylesheets and drawings; null for one that could not be read. */
    private suspend fun words(ids: List<String>): JSONObject {
        val found = JSONObject()
        ids.forEach { id -> found.put(id, bytes(id)?.let(::docsPlainText) ?: JSONObject.NULL) }
        return found
    }

    // Pictures

    private fun key(name: String): String {
        val id = name.removePrefix(WEB_FILE)
        return if (id == name) name else id + ":" + files[id]?.shown?.file?.key.orEmpty()
    }

    private suspend fun loadPictures(document: NessieDrawnDocument) {
        val missing = document.pictures.filter { key(it) !in loaded }
        val read = coroutineScope {
            missing.map { name ->
                async {
                    val image = when {
                        name.startsWith(WEB_FILE) -> bytes(name.removePrefix(WEB_FILE))?.let {
                            withContext(Dispatchers.Default) { DrawingPictures.decoded(it) }
                        }
                        name.startsWith(WEB_STOCK) -> stockPicture(session, name.removePrefix(WEB_STOCK))
                        else -> withContext(Dispatchers.Default) { DrawingPictures.written(name) }
                    }
                    key(name) to image
                }
            }.awaitAll()
        }
        read.forEach { (key, image) -> if (image != null) loaded[key] = image }
    }
}
