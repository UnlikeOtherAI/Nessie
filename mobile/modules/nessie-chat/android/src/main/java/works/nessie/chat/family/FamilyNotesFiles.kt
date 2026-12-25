package works.nessie.chat

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

/** A note's pictures and files: the document's own attachments. */
@Composable
internal fun FamilyNotesFiles(session: PageSession, pageId: String, writable: Boolean, close: () -> Unit) {
    val context = LocalContext.current
    val actions = rememberActions()
    val saver = rememberMailFileSaver(session, actions)
    var removing by remember { mutableStateOf<JSONObject?>(null) }
    val path = "/api/v1/knowledge/pages/${segment(pageId)}/attachments"
    val files = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) { session.projRows(path) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null && session.active()) {
            actions.submit("family-note-file", session.famHouse("files.addFailed")) {
                val file = DocsPickedFile.of(context.contentResolver, uri)
                session.upload(file.uri.toString(), file.name, file.mime, path)
                actions.refresh()
            }
        }
    }
    NessieSheet(
        title = session.famHouse("notes.note.files"), isPresented = true, onClose = close,
        size = NessieSheetSize.Large,
    ) {
        actions.error?.let { FamilyRefusalLine(it) }
        val rows = files.value
        when {
            rows == null && files.failed -> NessieErrorState(
                session.famHouse("files.attachmentsLoadError"), onRetry = { actions.refresh() },
            )
            rows == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            rows.isEmpty() -> NessieEmptyState(
                session.famHouse("files.noAttachments"), icon = NessieIconName.Paperclip,
            )
            else -> rows.forEach { file ->
                key(file.id) {
                    NessiePageMargin {
                        PageAttachment(
                            session, actions, file.text("filename"),
                            "/api/v1/knowledge/attachments/${segment(file.id)}/download", file.text("mime"), saver,
                            sizeBytes = file.text("sizeBytes").toLongOrNull() ?: -1,
                        )
                        if (writable) {
                            NessieLink(
                                session.famHouse("files.delete"), { removing = file },
                                icon = NessieIconName.Trash, destructive = true,
                            )
                        }
                    }
                }
            }
        }
        if (writable) NessiePageMargin {
            NessieButton(
                session.famHouse("files.addAttachment"), { picker.launch(arrayOf("*/*")) },
                icon = NessieIconName.Upload, fullWidth = true,
                isLoading = actions.busy == "family-note-file", enabled = actions.busy == null,
            )
        }
    }
    val asked = removing
    NessieConfirm(
        isPresented = asked != null,
        title = session.famHouse("files.deleteAttachmentQuestion"),
        confirmTitle = session.famHouse("files.delete"),
        cancelTitle = session.famHouse("files.cancel"),
        message = session.famHouse("files.attachmentDeleteBody", "filename" to asked?.text("filename").orEmpty()),
        onConfirm = {
            val file = asked ?: return@NessieConfirm
            actions.submit("family-note-file-remove", session.famHouse("files.removeFailed")) {
                session.exchange("/api/v1/knowledge/attachments/${segment(file.id)}", "DELETE")
                actions.refresh()
            }
        },
        onDismiss = { removing = null },
    )
}
