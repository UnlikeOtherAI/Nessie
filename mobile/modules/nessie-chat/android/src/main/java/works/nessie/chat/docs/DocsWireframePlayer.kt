package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

/**
 * What a wireframe is drawn from: its package, the routes of the packages beside it, and the files somebody is writing
 * into it right now.
 */
internal data class DocsWireframeReading(
    val body: String = "", val routes: List<String> = emptyList(), val draft: List<DocsDraftFile>? = null,
)

/** A wireframe while somebody tries it: the page on screen, the pages before it, and what its elements ask. */
internal class DocsWireframePlayer(private val session: PageSession, private val scope: CoroutineScope) {
    var view by mutableStateOf<DocsWireframeView?>(null)
        private set
    var document by mutableStateOf<NessieDrawnDocument?>(null)
        private set
    /** The pages walked through, so that a person can go back the way they came. */
    var trail by mutableStateOf(emptyList<String>())
        private set
    var question by mutableStateOf<DocsWireframeQuestion?>(null)
    var toast by mutableStateOf<NessieToast?>(null)
    var failed by mutableStateOf(false)
        private set

    private val screen = UUID.randomUUID().toString()
    private var reading = DocsWireframeReading()
    /** Counts what was asked, so that a late answer never covers a newer one. */
    private var turn = 0

    /**
     * Reads the package again when it or the packages beside it changed. The page on screen stays, unless somebody
     * begins to write another.
     */
    suspend fun read(next: DocsWireframeReading, file: String?) {
        if (reading == next && view != null) return
        reading = next
        open(view?.path ?: file)
    }

    suspend fun retry() = open(view?.path)

    suspend fun go(path: String) {
        val now = view?.path
        if (path == now) return
        if (now != null) trail = trail + now
        open(path)
    }

    suspend fun back() {
        val last = trail.lastOrNull() ?: return
        trail = trail.dropLast(1)
        open(last)
    }

    private fun request(action: String) = JSONObject().put("screen", screen).put("action", action)

    private suspend fun open(path: String?) {
        val request = request("openWireframe").put("body", reading.body).put("siblings", JSONArray(reading.routes))
            .put("close", session.docs("wireframe.close"))
        if (path != null) request.put("path", path)
        reading.draft?.let { draft ->
            request.put("draft", JSONArray(draft.map { JSONObject().put("path", it.path).put("text", it.text) }))
        }
        val mine = ++turn
        val next = try {
            DrawingReader.ask(request, DocsWireframeView::of)
        } catch (_: DrawingFailure) {
            null
        }
        if (mine != turn) return
        // Too little of the change stands to draw it: what is on screen stays.
        if (next == null && reading.draft != null && view != null) return
        failed = next == null
        if (next != null) {
            view = next
            document = next.document
        }
    }

    /** Returns the route of another package that the tap leads to. */
    suspend fun act(name: String): String? = take(request("act").put("name", name))

    suspend fun answer(key: String, value: String): String? {
        question = null
        return take(request("answer").put("name", key).put("value", value))
    }

    private suspend fun take(request: JSONObject): String? {
        val mine = ++turn
        val found = try {
            DrawingReader.ask(request, DocsWireframeTurn::of)
        } catch (_: DrawingFailure) {
            if (mine == turn) toast = NessieToast(session.docs("wireframe.actionError"))
            return null
        }
        if (found == null || mine != turn) return null
        found.document?.let { document = it }
        // A message that closes by itself must not take an open question with it.
        found.ask?.let { question = it }
        if (found.notices.isNotEmpty()) toast = NessieToast(found.notices.joinToString("\n") { it.words(session) })
        found.later?.let(::tickAfter)
        found.page?.let { go(it) }
        return found.sibling
    }

    /** A message of the wireframe that leaves by itself. */
    private fun tickAfter(milliseconds: Long) {
        val path = view?.path
        scope.launch {
            delay(milliseconds + 20)
            if (view?.path == path) act("tick")
        }
    }

    fun leave() = DrawingReader.leave(screen)
}

/** One player for as long as its screen exists. */
@Composable
internal fun rememberWireframePlayer(session: PageSession, page: DocsPage): DocsWireframePlayer {
    val scope = rememberCoroutineScope()
    val player = remember(page.id) { DocsWireframePlayer(session, scope) }
    DisposableEffect(player) { onDispose { player.leave() } }
    return player
}
