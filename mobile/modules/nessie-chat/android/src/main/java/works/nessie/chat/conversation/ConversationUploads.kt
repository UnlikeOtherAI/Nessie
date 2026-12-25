package works.nessie.chat

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import works.nessie.ui.*

private const val UPLOAD_LIMIT = 25L * 1024 * 1024
private const val FILE_LIMIT = 10

/** One file on its way to the server. It joins the draft once the server has it. */
internal class ConversationUpload(val id: String, val name: String, val size: Long) {
    var progress by mutableFloatStateOf(0f)
    var failed by mutableStateOf(false)
    var job: Job? = null
}

/** The composer's files in flight: each uploads by itself, shows how far it is, and can be cancelled. */
internal class ConversationUploads(private val scope: CoroutineScope) {
    var rows by mutableStateOf(emptyList<ConversationUpload>())
        private set
    var error by mutableStateOf<String?>(null)
    var removing by mutableStateOf<String?>(null)
    val uploading: Boolean get() = rows.any { !it.failed }

    fun add(session: PageSession, resolver: ContentResolver, draft: ConversationDraft, uris: List<Uri>) {
        if (uris.isEmpty() || draft.attempt != null) return
        val copy = session.copy
        error = null
        scope.launch {
            val picked = uris.map { uri -> uri to withContext(Dispatchers.IO) { resolver.describe(uri) } }
            val large = picked.filter { it.second.second > UPLOAD_LIMIT }.map { it.second.first ?: copy("Files") }
            val fitting = picked.filter { it.second.second <= UPLOAD_LIMIT }
            val room = (FILE_LIMIT - draft.files.size - rows.size).coerceAtLeast(0)
            val problems = mutableListOf<String>()
            if (large.isNotEmpty()) problems += copy("composer.fileTooLarge",
                android.icu.text.ListFormatter.getInstance(copy.locale).format(large),
                "${UPLOAD_LIMIT / (1024 * 1024)} MB")
            if (fitting.size > room) problems += copy("You can attach up to %lld files per message.", FILE_LIMIT)
            error = problems.joinToString(" ").ifEmpty { null }
            fitting.take(room).forEach { (uri, file) ->
                start(session, resolver, draft, uri, file.first ?: copy("Files"), file.second)
            }
        }
    }

    private fun start(
        session: PageSession, resolver: ContentResolver, draft: ConversationDraft, uri: Uri, name: String, size: Long,
    ) {
        val row = ConversationUpload(java.util.UUID.randomUUID().toString(), name, size)
        rows = rows + row
        row.job = scope.launch {
            try {
                val type = resolver.getType(uri) ?: "application/octet-stream"
                val uploaded = session.upload(uri.toString(), name, type, maxBytes = UPLOAD_LIMIT, size = size,
                    progress = { row.progress = it })
                if (uploaded.id.isEmpty()) throw PageFailure("ATTACHMENT_UNAVAILABLE")
                if (uploaded.text("filename").isEmpty()) uploaded.put("filename", name)
                if (!uploaded.has("sizeBytes") && size >= 0) uploaded.put("sizeBytes", size)
                draft.files = draft.files + uploaded
                draft.save()
                rows = rows - row
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                row.failed = true
            }
        }
    }

    fun cancel(row: ConversationUpload) {
        row.job?.cancel()
        rows = rows - row
        error = null
    }

    /** Takes a finished file out of the message and frees it on the server. */
    fun remove(session: PageSession, draft: ConversationDraft, id: String) {
        if (removing != null || draft.attempt != null) return
        removing = id
        error = null
        scope.launch {
            try {
                session.exchange("/api/attachments/${segment(id)}", "DELETE")
                draft.files = draft.files.filterNot { it.id == id }
                draft.save()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                if ((failure as? PageFailure)?.code == "HTTP_404") {
                    draft.files = draft.files.filterNot { it.id == id }
                    draft.save()
                } else error = session.copy("The file could not be removed. Try again.")
            } finally {
                removing = null
            }
        }
    }
}

/** The file's name and size, or -1 where the provider does not say. */
internal fun ContentResolver.describe(uri: Uri): Pair<String?, Long> = runCatching {
    query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
        if (!it.moveToFirst()) return@use null
        val size = it.getColumnIndex(OpenableColumns.SIZE)
        val name = it.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        (if (name >= 0) it.getString(name) else null) to
            (if (size >= 0 && !it.isNull(size)) it.getLong(size) else -1L)
    }
}.getOrNull() ?: (null to -1L)

@Composable
internal fun rememberConversationUploads(draft: ConversationDraft): ConversationUploads {
    val scope = rememberCoroutineScope()
    return remember(draft) { ConversationUploads(scope) }
}

/** The message's files. A tap opens one; removing it, or cancelling its upload, is the pill's own control. */
@Composable
internal fun ConversationDraftFiles(session: PageSession, draft: ConversationDraft, uploads: ConversationUploads) {
    val copy = session.copy
    val context = LocalContext.current
    draft.files.forEach { file ->
        ConversationDraftFile(session, file,
            onRemove = if (draft.attempt == null && uploads.removing == null) {
                { uploads.remove(session, draft, file.id) }
            } else null)
    }
    uploads.rows.forEach { row ->
        NessieAttachmentPill(row.name,
            detail = if (row.failed) copy("Upload failed")
            else row.size.takeIf { it >= 0 }?.let { attachmentSize(context, copy, it) },
            progress = if (row.failed) null else row.progress,
            onRemove = { uploads.cancel(row) })
    }
    uploads.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
}

@Composable
private fun ConversationDraftFile(session: PageSession, file: org.json.JSONObject, onRemove: (() -> Unit)?) {
    val actions = rememberActions()
    val copy = session.copy
    val name = file.text("filename").ifEmpty { copy("Files") }
    val path = "/api/attachments/${segment(file.id)}"
    val mime = file.attachmentContentType()
    val context = LocalContext.current
    val kind = attachmentPreviewKind(mime, name)
    var open by remember(file.id) { mutableStateOf(false) }
    val size = file.optLong("sizeBytes", -1).takeIf { it >= 0 }?.let { attachmentSize(context, copy, it) }
    NessieAttachmentPill(name, detail = size, onRemove = onRemove, onClick = {
        if (kind != null) open = true
        else openAttachment(session, context, actions, name, path, mime, share = false)
    })
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    if (open && kind != null) ScopedAttachmentPreview(session, name, path, kind, { open = false })
}
