package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/** One file of a page as somebody is writing it, ahead of its save. An HTML file has no name of its own here. */
internal data class DocsDraftFile(val path: String, val text: String)

private const val DRAFT_REST = 500L

/** Nobody has written for this long: the writer may be gone, so the server is asked. */
private const val DRAFT_SILENCE = 10_000L

/** A saved revision that never arrives stops hiding the page. */
private const val DRAFT_GRACE = 15_000L

/**
 * What the designer is writing into the open page, as it is written. The page's lane says that there is more, and the
 * server's copy of the draft says what, so nothing that was missed on the way matters. The draft stands over the saved
 * page until what it was saved as has arrived: the page never falls back in between. The same rules live in
 * ios/Docs/DocsLiveDraft.swift, and in `facades/knowledge/live-draft.ts` on the web.
 */
internal class DocsLiveDraft(
    private val session: PageSession, private val pageId: String, private val scope: CoroutineScope,
) {
    /** Null while nobody writes. */
    var files by mutableStateOf<List<DocsDraftFile>?>(null)
        private set

    private var writes = false

    /** The lane told of something that has not been read yet. */
    private var isBehind = false
    private var looked = 0L
    private var saved: String? = null
    private var revision = ""
    private var reading: Job? = null

    /** The lane is open, or more is being written: the draft is read until nobody writes. */
    fun follow() {
        writes = true
        isBehind = true
        if (reading?.isActive == true) return
        reading = scope.launch {
            while (look()) delay(DRAFT_REST)
        }
    }

    fun hear(event: JSONObject) {
        if (event.text("type") != "end") {
            saved = null
            follow()
            return
        }
        writes = false
        val next = event.text("saved")
        if (next.isEmpty() || next == revision) {
            settle()
            return
        }
        saved = next
        scope.launch {
            delay(DRAFT_GRACE)
            if (saved == next) settle()
        }
    }

    /** The page now shows this saved revision. */
    fun shown(revision: String) {
        this.revision = revision
        if (saved == revision) settle()
    }

    /**
     * Something stands over the screen, and the lane is closed. The page stays as it was last seen; the lane says
     * what became of it when it opens again.
     */
    fun rest() {
        reading?.cancel()
        writes = false
    }

    private fun settle() {
        saved = null
        files = null
    }

    /** Reads the draft when there is more of it. Answers false once nobody writes. */
    private suspend fun look(): Boolean {
        if (!writes || !session.active()) return false
        val now = System.currentTimeMillis()
        if (!isBehind && now - looked < DRAFT_SILENCE) return true
        isBehind = false
        looked = now
        val found = try {
            session.get("/api/v1/knowledge/pages/${segment(pageId)}/live-draft").optJSONObject("draft")
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Log.w("Docs", "the live draft was not read", error)
            return writes
        }
        if (found == null) {
            // The lane has said more since the question was asked: the answer is older than that.
            if (isBehind) return true
            writes = false
            if (saved == null) files = null
            return false
        }
        // An end that was heard meanwhile keeps the last words there were.
        if (!writes && saved == null) return false
        DocsDesignChats.began(pageId)
        files = found.rows("files").map { DocsDraftFile(it.text("path"), it.text("text")) }
        return writes
    }
}

/** The live draft of the page that [presence] holds the lane of. A page that only shows one version [follows] none. */
@Composable
internal fun rememberLiveDraft(
    session: PageSession, presence: DocsPresence, pageId: String, follows: Boolean = true,
): DocsLiveDraft {
    val scope = rememberCoroutineScope()
    val live = remember(pageId) { DocsLiveDraft(session, pageId, scope) }
    if (follows) {
        presence.connected = live::follow
        presence.heard = { name, data -> if (name == "page.draft") live.hear(data) }
    }
    val visible = pageCanAcknowledge()
    LaunchedEffect(live, visible) { if (!visible) live.rest() }
    return live
}
