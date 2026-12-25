package works.nessie.chat

import android.content.ContentResolver
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

/** `attachmentIds` of `CreateCommsConversationTicketSchema`. */
private const val TICKET_FILE_LIMIT = 50

/** The person's own files for a ticket. The server has each of them before the ticket names it. */
internal class InboxTicketFiles {
    var rows by mutableStateOf(emptyList<JSONObject>())
        private set
    var uploading by mutableStateOf(false)
        private set
    /** The file on its way, and how much of it has arrived. */
    var current by mutableStateOf("")
        private set
    var progress by mutableFloatStateOf(0f)
        private set
    var problems by mutableStateOf(emptyList<String>())
        private set
    val full get() = rows.size >= TICKET_FILE_LIMIT

    suspend fun add(session: PageSession, resolver: ContentResolver, chosen: List<Uri>) {
        if (uploading || chosen.isEmpty()) return
        uploading = true
        problems = emptyList()
        try {
            for (uri in chosen.take(TICKET_FILE_LIMIT - rows.size)) {
                val (found, size) = withContext(Dispatchers.IO) { resolver.describe(uri) }
                val name = found ?: session.copy("Files")
                current = name
                progress = 0f
                try {
                    val file = session.upload(uri.toString(), name,
                        resolver.getType(uri) ?: "application/octet-stream", size = size, progress = { progress = it })
                    if (file.id.isEmpty()) throw PageFailure("ATTACHMENT_UNAVAILABLE")
                    if (file.text("filename").isEmpty()) file.put("filename", name)
                    if (session.active()) rows = rows + file
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    problems = problems + session.mail("media.uploadFailed", name)
                }
            }
        } finally {
            uploading = false
            current = ""
        }
    }

    fun remove(file: JSONObject) { rows = rows - file }
}

/** It stays on the page while a draft is written, so a file on its way is not lost. */
@Composable
internal fun InboxTicketUploads(session: PageSession, files: InboxTicketFiles, editable: Boolean) {
    val resolver = LocalContext.current.contentResolver
    val scope = rememberCoroutineScope()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { chosen ->
        scope.launch { files.add(session, resolver, chosen) }
    }
    PageButton(session.inbox("composer.attachFiles"), editable && !files.uploading && !files.full) {
        picker.launch(arrayOf("*/*"))
    }
    files.rows.forEach { file ->
        NessiePageMargin {
            NessieAttachmentPill(file.text("filename"), onRemove = if (editable) ({ files.remove(file) }) else null)
        }
    }
    if (files.current.isNotEmpty()) NessiePageMargin {
        NessieAttachmentPill(files.current, progress = files.progress)
    }
    files.problems.forEach { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
}
