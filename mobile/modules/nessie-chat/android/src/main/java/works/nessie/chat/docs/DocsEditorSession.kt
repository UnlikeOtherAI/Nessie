package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessieSaveState

private const val BODY_REST = 2_000L
private const val FIELD_REST = 800L
private const val REVISION_CONFLICT = "KNOWLEDGE_PAGE_REVISION_CONFLICT"

private enum class DocsDraftField { Title, Labels, Summary, Body }

private const val HOLD_REST = 300L

/**
 * The saving half of an open document, as the web's `usePageAutosave`: changes save themselves after a pause,
 * every write is fenced on the revision last read. What the server has not confirmed is held on the device, so a
 * failed or beaten write, a closed editor or a killed app loses nothing.
 * The server folds a sitting's writes into one version and mints it when the person seals it or leaves.
 */
internal class DocsEditorSession(
    val session: PageSession, opened: DocsPage, content: DocsContent,
    private val drafts: DocsDraftStore, restoring: DocsDraft? = null,
) {
    /** Outlives the sheet, so the write that seals a sitting finishes after it closes. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val writes = Mutex()
    private var timer: Job? = null
    private var holding: Job? = null
    private var dirty = emptySet<DocsDraftField>()
    private var sending = emptySet<DocsDraftField>()
    private var changedAt = System.currentTimeMillis()

    /** Something was written since the last sealing save, so leaving has a version to mint. */
    private var unsealed = false

    var page by mutableStateOf(opened)
        private set
    var blocks by mutableStateOf(content.blocks.ifEmpty { listOf(DocsBlock.Paragraph(emptyList())) })
        private set

    /** Set for a Markdown body, which is edited as text. The blocks are then not written. */
    var markdown by mutableStateOf(content.markdown)
        private set
    var title by mutableStateOf(opened.title)
        private set
    var labels by mutableStateOf(opened.labels.joinToString(", "))
        private set
    var summary by mutableStateOf(opened.summary)
        private set
    var state by mutableStateOf(NessieSaveState.Idle)
        private set
    var message by mutableStateOf<String?>(null)
        private set

    /** Set when somebody else's write beat this one: the words are held, and the reader offers them back. */
    var beaten by mutableStateOf(false)
        private set

    /** Changes not yet on the server. */
    val unsaved: Boolean get() = dirty.isNotEmpty() || sending.isNotEmpty()

    init {
        if (restoring != null) restore(restoring)
    }

    private fun restore(draft: DocsDraft) {
        draft.title?.let { title = it; dirty = dirty + DocsDraftField.Title }
        draft.labels?.let { labels = it; dirty = dirty + DocsDraftField.Labels }
        draft.summary?.let { summary = it; dirty = dirty + DocsDraftField.Summary }
        draft.body?.let { body ->
            if (DocsContent.heldAsSource(body, markdown)) {
                markdown = body
            } else {
                blocks = DocsHTMLReader.read(body).blocks.ifEmpty { listOf(DocsBlock.Paragraph(emptyList())) }
            }
            dirty = dirty + DocsDraftField.Body
        }
        changed(BODY_REST)
    }

    fun <T> edit(change: (MutableList<DocsBlock>) -> T): T {
        val next = blocks.toMutableList()
        val result = change(next)
        if (next != blocks) {
            blocks = next
            dirty = dirty + DocsDraftField.Body
            changed(BODY_REST)
        }
        return result
    }

    fun write(value: String) {
        if (value == markdown) return
        markdown = value
        dirty = dirty + DocsDraftField.Body
        changed(BODY_REST)
    }

    fun rename(value: String) {
        if (value == title) return
        title = value
        dirty = dirty + DocsDraftField.Title
        changed(FIELD_REST)
    }

    fun relabel(value: String) {
        if (value == labels) return
        labels = value
        dirty = dirty + DocsDraftField.Labels
        changed(FIELD_REST)
    }

    fun summarise(value: String) {
        if (value == summary) return
        summary = value
        dirty = dirty + DocsDraftField.Summary
        changed(FIELD_REST)
    }

    /** Writes what the server has not confirmed to the device. Nothing left unconfirmed removes the copy. */
    private fun hold(): Boolean {
        holding?.cancel()
        val unconfirmed = dirty + sending
        return try {
            if (unconfirmed.isEmpty()) {
                drafts.clear()
            } else {
                drafts.write(
                    DocsDraft(
                        page.revision, changedAt,
                        title = title.takeIf { DocsDraftField.Title in unconfirmed },
                        labels = labels.takeIf { DocsDraftField.Labels in unconfirmed },
                        summary = summary.takeIf { DocsDraftField.Summary in unconfirmed },
                        body = if (DocsDraftField.Body in unconfirmed) DocsContent.stored(markdown, blocks) else null,
                    ),
                )
            }
            true
        } catch (error: Exception) {
            message = session.docs("held.notKept")
            false
        }
    }

    private fun changed(rest: Long) {
        timer?.cancel()
        changedAt = System.currentTimeMillis()
        holding?.cancel()
        holding = scope.launch {
            delay(HOLD_REST)
            hold()
        }
        if (title.isBlank()) {
            message = session.docs("message.titleRequired")
            return
        }
        message = null
        timer = scope.launch {
            delay(rest)
            // The write is its own job: a later keystroke cancels the wait, never a request in flight.
            scope.launch { save() }
        }
    }

    /** Sends what has changed, one request at a time. [seal] closes the open version. False when nothing stored. */
    suspend fun save(seal: Boolean = false, comment: String? = null): Boolean {
        if (dirty.isNotEmpty()) hold()
        return writes.withLock {
            when {
                beaten -> false
                !(dirty.isNotEmpty() || (seal && unsealed) || comment != null) -> true
                title.isBlank() -> {
                    message = session.docs("message.titleRequired")
                    false
                }
                else -> write(seal, comment)
            }
        }
    }

    private suspend fun write(seal: Boolean, comment: String?): Boolean {
        sending = dirty
        dirty = emptySet()
        val body = JSONObject()
            .put("title", title.trim())
            .put("version", seal || comment != null)
            .put("labels", JSONArray(docsLabelNames(labels)))
        if (DocsDraftField.Body in sending) body.put("body", DocsContent.stored(markdown, blocks))
        if (DocsDraftField.Summary in sending) body.put("summary", summary)
        if (comment != null) body.put("changeComment", comment)
        state = NessieSaveState.Saving
        return try {
            val path = "/api/v1/knowledge/pages/${segment(page.id)}"
            val answer = session.fenced(path, "PATCH", body, page.revision)
            page = DocsPage.of(answer) ?: throw PageFailure(DocsApi.pageMissing)
            sending = emptySet()
            unsealed = !(seal || comment != null) || dirty.isNotEmpty()
            state = NessieSaveState.Saved
            hold()
            true
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            dirty = dirty + sending
            sending = emptySet()
            state = NessieSaveState.Failed
            if ((error as? PageFailure)?.detail?.optString("code") == REVISION_CONFLICT) {
                // The reader offers the words beside what beat them. Without a copy on the device they stay here.
                if (hold()) {
                    timer?.cancel()
                    beaten = true
                }
            } else {
                val reason = error.refusal(session.docs("message.saveError"))
                if (hold()) message = reason + " " + session.docs("held.kept")
            }
            false
        }
    }

    /** The app is leaving the front: the words reach the device first, then the server. */
    fun flush() {
        if (dirty.isNotEmpty()) hold()
        scope.launch { save() }
    }

    fun name(comment: String) {
        scope.launch { save(comment = comment) }
    }

    /** Seals this sitting, then publishes exactly the version that leaves. */
    suspend fun publish(): Boolean {
        timer?.cancel()
        if (!save(seal = true)) return false
        return try {
            page = DocsApi.publish(session, page)
            true
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            message = error.refusal(session.docs("error.actionFailed"))
            false
        }
    }

    /** Leaving the editor mints what this sitting wrote. */
    fun leave() {
        timer?.cancel()
        if (beaten) return
        if (dirty.isNotEmpty()) hold()
        scope.launch { save(seal = true) }
    }
}
