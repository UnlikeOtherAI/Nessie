package works.nessie.chat

import android.content.ContentResolver
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

internal const val MAIL_FILE_LIMIT = 10
private const val MAIL_BYTE_LIMIT = 25L * 1024 * 1024

/** One file on its way. It joins the email once the server has it, and Send waits for that. */
internal class MailUpload(val uri: Uri, val name: String, val size: Long) {
    var progress by mutableFloatStateOf(0f)
    var problem by mutableStateOf<String?>(null)
    var job: Job? = null
}

/** The email's files in flight. One that failed stays, says so, and is tried again or taken out by the person. */
internal class MailUploads(private val scope: CoroutineScope) {
    var rows by mutableStateOf(emptyList<MailUpload>())
        private set
    var problem by mutableStateOf<String?>(null)
    /** Files the server has, until the composer takes them. A renewed sign-in rebuilds the composer meanwhile. */
    var arrived by mutableStateOf(emptyList<JSONObject>())
        private set
    val pending get() = rows.isNotEmpty() || arrived.isNotEmpty()

    fun hand(draft: MailDraftFields) {
        val files = arrived
        if (files.isEmpty()) return
        draft.attachments = draft.attachments.filterNot { held -> files.any { it.id == held.id } } + files
        arrived = emptyList()
    }

    fun add(session: PageSession, resolver: ContentResolver, draft: MailDraftFields, chosen: List<Uri>) {
        if (chosen.isEmpty()) return
        problem = null
        scope.launch {
            val files = chosen.map { uri ->
                val (name, size) = withContext(Dispatchers.IO) { resolver.describe(uri) }
                MailUpload(uri, name ?: session.copy("Files"), size)
            }
            val room = (MAIL_FILE_LIMIT - draft.files - arrived.size - rows.size).coerceAtLeast(0)
            var free = MAIL_BYTE_LIMIT - draft.bytes - rows.sumOf { it.size.coerceAtLeast(0) }
            val accepted = files.take(room).filter { file ->
                (file.size <= free).also { if (it) free -= file.size.coerceAtLeast(0) }
            }
            if (accepted.size < files.size) problem = session.mail("filesTooLarge")
            rows = rows + accepted
            accepted.forEach { start(session, resolver, it) }
        }
    }

    fun start(session: PageSession, resolver: ContentResolver, row: MailUpload) {
        row.problem = null
        row.progress = 0f
        row.job = scope.launch {
            try {
                val type = resolver.getType(row.uri) ?: "application/octet-stream"
                val file = session.upload(row.uri.toString(), row.name, type, maxBytes = MAIL_BYTE_LIMIT,
                    size = row.size, progress = { row.progress = it })
                if (file.id.isEmpty()) throw PageFailure("ATTACHMENT_UNAVAILABLE")
                if (file.text("filename").isEmpty()) file.put("filename", row.name)
                if (!file.has("sizeBytes") && row.size >= 0) file.put("sizeBytes", row.size)
                arrived = arrived + file
                rows = rows - row
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                row.problem = session.mail("media.uploadFailed", row.name)
            }
        }
    }

    fun remove(row: MailUpload) {
        row.job?.cancel()
        rows = rows - row
        problem = null
    }
}

/** The files of an email: what it holds, what is on its way, and what did not arrive. */
@Composable
internal fun MailComposeFiles(session: PageSession, draft: MailDraftFields, uploads: MailUploads, enabled: Boolean) {
    val context = LocalContext.current
    fun size(bytes: Long) = bytes.takeIf { it >= 0 }?.let { attachmentSize(context, session.copy, it) }
    draft.attachments.forEach { file ->
        NessieAttachmentPill(file.text("filename").ifEmpty { file.text("name") },
            detail = size(file.optLong("sizeBytes", -1)),
            onRemove = if (enabled) ({ draft.attachments = draft.attachments - file }) else null)
    }
    draft.forwarded.forEach { file ->
        NessieAttachmentPill(file.name, detail = size(file.bytes),
            onRemove = if (enabled) ({ draft.forwarded = draft.forwarded - file }) else null)
    }
    draft.documents.forEach { file ->
        NessieAttachmentPill(file.text("title"), icon = NessieIconName.FileText,
            onRemove = if (enabled) ({ draft.documents = draft.documents - file }) else null)
    }
    uploads.rows.forEach { row ->
        val problem = row.problem
        if (problem == null) {
            NessieAttachmentPill(row.name, detail = size(row.size), progress = row.progress,
                onRemove = { uploads.remove(row) })
        } else NessiePageMargin {
            NessieNotice(problem, tone = NessieTone.Danger) {
                NessieLink(session.mail("mail.tryAgain"), {
                    uploads.start(session, context.contentResolver, row)
                })
                NessieLink(session.mail("remove"), { uploads.remove(row) }, destructive = true)
            }
        }
    }
    uploads.problem?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
}

/** Everything a person adds to an email: files, team documents, and what the text itself shows. */
@Composable
internal fun MailComposeAttach(
    session: PageSession, account: AndroidMailAccount, draft: MailDraftFields, uploads: MailUploads,
    media: PageActions, enabled: Boolean,
) {
    val resolver = LocalContext.current.contentResolver
    val current by rememberUpdatedState(draft)
    fun take(files: List<Uri>) { if (session.active()) uploads.add(session, resolver, current, files) }
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { take(it) }
    var picking by remember { mutableStateOf(false) }
    val free = enabled && draft.files + uploads.rows.size < MAIL_FILE_LIMIT
    NessiePageMargin {
        NessieMenu(listOf(listOf(
            NessieMenuItem(session.copy("Attach from Nessie Documents"), NessieIconName.FileText, enabled = free) {
                picking = true
            },
            NessieMenuItem(session.copy("Choose File"), NessieIconName.Folder, enabled = free) {
                files.launch(arrayOf("*/*"))
            },
            NessieMenuItem(session.copy("Photos and videos"), NessieIconName.Image, enabled = free) {
                files.launch(arrayOf("image/*", "video/*"))
            },
        )), session.mail("addAttachment")) {
            NessieChip(session.mail("addAttachment"), icon = NessieIconName.Paperclip)
        }
    }
    fun append(markup: String) {
        // Pictures and links to documents need a formatted email.
        draft.format(true)
        draft.body = draft.body + (if (draft.body.isBlank()) "" else "\n\n") + markup
    }
    // Pictures and videos in the text need a mailbox that sends them with the email, as on the web.
    if (account.source == "mailbox" && enabled) {
        OutreachEmailMedia(session, media, ::append)
        media.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    }
    // A link shares the document when the email goes out, which only a mailbox sent by our own server can do.
    if (picking) MailDocuments(session, { picking = false }, links = account.source == "mailbox",
        attached = draft.documents.map { it.id }.toSet(), onPicked = { document, link ->
        if (link) {
            val title = document.text("title").ifEmpty { session.copy("Untitled document") }.replace("]", "\\]")
            append("[$title](/documents/${segment(document.text("spaceId"))}/${segment(document.id)})")
        } else if (draft.documents.none { it.id == document.id }) draft.documents = draft.documents + document
    })
}
