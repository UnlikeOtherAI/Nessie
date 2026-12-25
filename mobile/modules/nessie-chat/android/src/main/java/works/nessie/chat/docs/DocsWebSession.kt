package works.nessie.chat

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import works.nessie.ui.NessieSaveState
import java.io.File
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.Charset
import java.time.Instant
import java.time.format.DateTimeParseException
import java.util.UUID

/** Each save uploads the whole file. */
private const val WEB_REST = 1_000L
private const val WEB_HOLD_REST = 300L

/** "Saved" stands for a moment and leaves by itself. */
private const val WEB_SAVED = 2_000L
private const val FILE_CONFLICT = "KNOWLEDGE_FILE_VERSION_CONFLICT"

/** The stored bytes of one version, for a reader that keeps no file. */
internal suspend fun DocsApi.bytes(session: PageSession, page: DocsPage, version: DocsVersion, cache: File): ByteArray {
    val file = pageCacheFile(session.download(downloadPath(page, version), page.title), cache)
    return withContext(Dispatchers.IO) {
        try {
            file.readBytes()
        } finally {
            file.delete()
        }
    }
}

/** The words of a UTF-8 file, or null for one that is not UTF-8 throughout. */
internal fun docsPlainText(bytes: ByteArray): String? = try {
    Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString()
} catch (_: CharacterCodingException) {
    null
}

/**
 * The saving half of an open HTML file: what is typed saves itself after a pause, every upload names the version its
 * words were written over, and what the server has not confirmed is held on the device.
 */
internal class DocsWebSession(
    private val session: PageSession, private val context: Context, private val drafts: DocsDraftStore,
) {
    /** Outlives the screen, so the upload that seals a sitting finishes after it closes. */
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    var edit by mutableStateOf<DocsHtmlEdit?>(null)
        private set
    var state by mutableStateOf(NessieSaveState.Idle)
        private set
    var failed by mutableStateOf(false)
        private set

    /** Says which words are newer, when some were still held on this device. */
    var restored by mutableStateOf<String?>(null)
        private set
    var notKept by mutableStateOf(false)
        private set

    /** False for a file that is not UTF-8: saving its words would change the rest of it. */
    var isPlain by mutableStateOf(true)
        private set

    private data class Wish(val seal: Boolean = false, val review: String? = null) {
        fun with(other: Wish?) = Wish(seal || other?.seal == true, review ?: other?.review)
    }

    private var page: DocsPage? = null
    private var changed: () -> Unit = {}
    private var looked = false
    private var wish: Wish? = null

    /** What a refused save was to do. */
    private var lost: Wish? = null
    private var writing = false
    private var timer: Job? = null
    private var holding: Job? = null

    /** Reads a version unless this screen is past it. [changed] asks for the newest version of the page. */
    suspend fun read(page: DocsPage, version: DocsVersion, writable: Boolean, changed: () -> Unit) {
        this.page = page
        this.changed = changed
        if (edit?.wants(version.file) != false) {
            try {
                take(DocsApi.bytes(session, page, version, context.cacheDir), version.file)
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                failed = edit == null
                return
            }
        }
        if (writable && isPlain) lookForHeld(page, version)
        if (writable && edit?.isWaiting == true) rest()
    }

    private suspend fun take(bytes: ByteArray, revision: DocsFileRevision) {
        val text = withContext(Dispatchers.Default) { docsPlainText(bytes) }
        isPlain = text != null
        // An old file that says nothing else is in the letters browsers take it for.
        val words = text ?: String(bytes, Charset.forName("windows-1252"))
        edit = edit?.arrive(revision, words) ?: DocsHtmlEdit(revision, words)
        failed = false
    }

    /** Words that an earlier sitting could not save. */
    private fun lookForHeld(page: DocsPage, version: DocsVersion) {
        if (looked) return
        looked = true
        try {
            val draft = drafts.read() ?: return
            val words = draft.body ?: return
            if (words == edit?.draft) return
            val saved = try {
                Instant.parse(page.updatedAt).toEpochMilli()
            } catch (_: DateTimeParseException) {
                0L
            }
            val moved = saved > draft.writtenAt || draft.revision != version.draftRevision
            edit = edit?.restore(words, moved)
            restored = session.docsDraftStanding(draft, moved, page.updatedAt)
        } catch (error: Exception) {
            Log.w("NessieDocs", "a held edit was not read", error)
        }
    }

    // Typing

    fun type(text: String) {
        val now = edit ?: return
        if (text == now.draft) return
        val next = now.type(text)
        edit = next
        holding?.cancel()
        holding = scope.launch {
            delay(WEB_HOLD_REST)
            hold()
        }
        if (next.isWaiting) rest() else timer?.cancel()
    }

    private fun rest() {
        timer?.cancel()
        timer = scope.launch {
            delay(WEB_REST)
            timer = null
            save(Wish())
        }
    }

    /** Keeps what the server has not confirmed on the device. Nothing left unconfirmed removes the copy. */
    private fun hold() {
        val now = edit
        // Words that were not looked for yet must not be cleared.
        if (now == null || !looked) return
        val words = now.unsaved
        notKept = try {
            if (words == null) {
                drafts.clear()
                restored = null
            } else {
                drafts.write(DocsDraft(now.head.draft, System.currentTimeMillis(), body = words))
            }
            false
        } catch (error: Exception) {
            Log.w("NessieDocs", "a held edit was not kept", error)
            words != null
        }
    }

    /** Leaving the text or the app: what was typed is saved now. */
    fun flush() {
        if (edit?.isWaiting != true) return
        hold()
        save(Wish())
    }

    /** Leaving the file closes the sitting, so that the next one starts a version of its own. */
    fun leave() {
        if (!looked) return
        if (edit?.unsaved != null) hold()
        save(Wish(seal = true))
    }

    fun retry() {
        val last = lost ?: Wish()
        lost = null
        save(last)
    }

    /** The person has looked at the newer words and settled what stands. */
    fun resolve() {
        val review = edit?.review ?: return
        save(Wish(review = review))
    }

    // Saving

    /** One request at a time: what is asked for meanwhile goes into the next. */
    private fun save(next: Wish) {
        timer?.cancel()
        wish = next.with(wish)
        if (writing) return
        writing = true
        scope.launch {
            try {
                while (true) {
                    val now = wish ?: break
                    wish = null
                    send(now)
                }
            } finally {
                writing = false
            }
        }
    }

    private suspend fun send(next: Wish) {
        val page = page ?: return
        val now = edit ?: return
        val upload = now.upload(next.seal, next.review)
        if (upload == null) {
            edit = now.agreeing(next.review)
            hold()
            return
        }
        val before = state
        state = NessieSaveState.Saving
        try {
            val saved = write(page, upload)
            if (saved != null) edit = edit?.stored(upload, saved.file)
            lost = null
            hold()
            showSaved()
            changed()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            hold()
            if ((error as? PageFailure)?.detail?.optString("code") == FILE_CONFLICT) {
                // Nothing is lost: these words go on top of the newer version as soon as it is read.
                state = before
                changed()
            } else {
                lost = next.with(wish)
                wish = null
                state = NessieSaveState.Failed
            }
        }
    }

    private suspend fun write(page: DocsPage, upload: DocsHtmlUpload): DocsVersion? {
        val written = File(context.cacheDir, "docs-web-${UUID.randomUUID()}")
        try {
            withContext(Dispatchers.IO) { written.writeText(upload.text) }
            val file = DocsPickedFile(Uri.fromFile(written), page.title, page.mime.ifEmpty { "text/html" })
            return DocsApi.uploadVersion(session, page, file, upload.base, upload.seal)
        } finally {
            written.delete()
        }
    }

    private fun showSaved() {
        state = NessieSaveState.Saved
        scope.launch {
            delay(WEB_SAVED)
            if (state == NessieSaveState.Saved) state = NessieSaveState.Idle
        }
    }
}
