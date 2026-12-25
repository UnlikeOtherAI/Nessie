package works.nessie.chat

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** What the comment-delete path writes as the reason, so it is read as a system note, not a quote. */
private const val REMOVED_WITH_COMMENT = "Removed with the comment."

/** A file on its way onto the ticket, named from the moment it is chosen. */
internal class TicketUpload(val name: String, val failed: Boolean = false)

/** A chosen file's name and kind, as the system's picker describes them. */
private fun describe(context: Context, uri: Uri): Pair<String, String> {
    val resolver = context.contentResolver
    val mime = resolver.getType(uri)?.substringBefore(';')?.trim().orEmpty()
    val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    }?.substringAfterLast('/')?.takeIf(String::isNotBlank) ?: uri.lastPathSegment ?: "file"
    return name to mime.ifEmpty { "application/octet-stream" }
}

/**
 * Files on the ticket. An upload lands the moment its bytes are up; a removal is a mark, not a
 * delete: the row stays and says who removed it, when and why.
 */
@Composable
internal fun TicketAttachmentsSection(store: TicketStore) {
    val session = store.session
    val context = LocalContext.current
    val links = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    var removing by remember { mutableStateOf<JSONObject?>(null) }
    var opened by remember { mutableStateOf<JSONObject?>(null) }
    val files = store.attachments
    val uploads = store.uploads
    val editable = store.editable && !store.writing && uploads.isEmpty()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        scope.launch { uris.take(LIMIT - uploads.size).forEach { upload(context, store, it) } }
    }

    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        NessieSectionHeader(session.ticket("attachments.title"))
        when {
            files == null && "attachments" in store.failures -> NessieSection {
                TicketFailure(session.ticket("attachments.loadError")) { scope.launch { store.readAttachments() } }
            }
            files == null -> NessieSection { NessieSpinner() }
            else -> {
                if (files.isEmpty() && uploads.isEmpty()) {
                    NessieSection {
                        NessieListRow(
                            session.proj("attachments.empty"),
                            leading = NessieRowLeading.Icon(NessieIconName.Paperclip),
                        )
                    }
                }
                files.filter { it.isNull("removed") }.forEach { file ->
                    TicketAttachmentCard(store, file, editable, { removing = file }, { opened = it })
                }
                files.filter { !it.isNull("removed") }.forEach { file ->
                    NessieAttachmentPill(
                        session.ticket("attachments.removed") + " · " + file.text("filename"),
                        detail = removal(session, store, file.obj("removed")),
                        icon = ticketFileIcon(file.text("mime"), file.text("filename")),
                        onClick = { open(links, file) { opened = it } },
                    )
                }
            }
        }
        if (files != null) NessieSection { TicketUploadRows(store, editable) { picker.launch(arrayOf("*/*")) } }
    }
    removing?.let { file ->
        NessieSheet(
            session.ticket("attachments.removeTitle", "name" to file.text("filename")), true, { removing = null },
            confirm = NessieSheetAction(
                session.ticket("attachments.remove"), enabled = !store.writing, isLoading = store.writing,
            ) {
                store.change(session.ticket("attachments.removeError", "name" to file.text("filename"))) {
                    val reason = store.removalReason.trim().takeIf(String::isNotEmpty)
                    val marked = session.exchange(
                        "${store.taskPath}/attachments/${segment(file.id)}", "DELETE",
                        reason?.let { JSONObject().put("reason", it) },
                    ).obj("data")
                    store.attachments = store.attachments?.map { if (it.id == marked.id) marked else it }
                    store.removalReason = ""
                    removing = null
                }
            },
        ) {
            TicketAttachmentRemoval(store, file)
        }
    }
    opened?.let { file -> TicketAttachmentOpen(store, file) { opened = null } }
}

private const val LIMIT = 10

/** The way to add a file, and each file on its way up. */
@Composable
private fun TicketUploadRows(store: TicketStore, editable: Boolean, choose: () -> Unit) {
    val session = store.session
    if (store.editable && store.uploads.isEmpty()) {
        NessieListRow(
            session.ticket("attachments.uploadFile"),
            leading = NessieRowLeading.Icon(NessieIconName.Upload, NessieTone.Accent), onClick = choose,
        )
    }
    store.uploads.forEach { upload ->
        NessieListRow(
            upload.name,
            subtitle = session.ticket("attachments.uploadFailed").takeIf { upload.failed }
                ?: session.copy("Uploading…"),
            leading = NessieRowLeading.Icon(
                if (upload.failed) NessieIconName.CircleAlert else NessieIconName.Upload,
                if (upload.failed) NessieTone.Danger else NessieTone.Neutral,
            ),
            destructive = upload.failed,
            onClick = if (upload.failed) ({ store.uploads = store.uploads - upload }) else null,
        )
    }
}

/** Where a mirrored ticket's file came from. */
private fun fromProvider(session: PageSession, file: JSONObject): String? {
    val provider = ticketProvider(file.obj("external").text("provider"))
    return session.ticket("attachments.fromProvider", "provider" to provider).takeIf { !file.isNull("external") }
}

/** A file on the ticket: its size, where it came from, who put it here and when. */
@Composable
private fun TicketAttachmentCard(
    store: TicketStore, file: JSONObject, editable: Boolean, remove: () -> Unit, opened: (JSONObject) -> Unit,
) {
    val session = store.session
    val context = LocalContext.current
    val links = LocalUriHandler.current
    val parts = listOf(
        attachmentSize(context, session.copy, file.text("sizeBytes").toLongOrNull() ?: 0),
        fromProvider(session, file),
        store.name(file.text("uploaderUserId")).takeIf { file.text("uploaderUserId").isNotEmpty() },
        session.projAgo(file.text("createdAt")),
    ).filterNotNull().filter(String::isNotBlank)
    NessieAttachmentPill(
        file.text("filename"), detail = projDetails(*parts.toTypedArray()),
        icon = ticketFileIcon(file.text("mime"), file.text("filename")),
        onClick = { open(links, file, opened) }, onRemove = if (editable) remove else null,
    )
}

/** Who removed it, when, and why (docs: `board-labels-and-attachment-removal.md` §9). */
private fun removal(session: PageSession, store: TicketStore, removal: JSONObject): String {
    val delegated = removal.optJSONObject("delegatedOwner")
    val who = when {
        delegated != null -> TicketWorkWords.delegatedName(session, delegated)
        removal.text("byUserId").isNotEmpty() -> store.name(removal.text("byUserId"))
        removal.text("byAgentId").isNotEmpty() -> store.name(removal.text("byAgentId"))
        else -> session.ticket("attachments.someone")
    }
    val reason = removal.text("reason")
    return projDetails(
        session.ticket("attachments.removedBy") + " " + who,
        session.projAgo(removal.text("at")),
        when {
            reason == REMOVED_WITH_COMMENT -> session.ticket("attachments.removedWithComment")
            reason.isNotEmpty() -> "“$reason”"
            else -> ""
        },
    )
}

/** A link to the provider opens there; any other file opens in the sheet. */
private fun open(links: androidx.compose.ui.platform.UriHandler, file: JSONObject, opened: (JSONObject) -> Unit) {
    val path = file.text("downloadPath")
    val outward = file.obj("external").text("status") == "link" && path.startsWith("https://")
    if (outward) links.openUri(path) else opened(file)
}

/** Why a file is taken off. Said first when it is also shown in the description or a comment. */
@Composable
private fun TicketAttachmentRemoval(store: TicketStore, file: JSONObject) {
    val session = store.session
    val where = if (file.text("commentId").isEmpty()) "attachments.description" else "attachments.comment"
    NessiePageMargin { NessieText(session.ticket("attachments.removeBody"), color = NessieColorRole.Ink) }
    if (file.optBoolean("inline")) {
        NessiePageMargin {
            val inline = session.ticket("attachments.inlineBody", "where" to session.proj(where))
            NessieText(inline, color = NessieColorRole.InkMuted)
        }
    }
    NessiePageMargin {
        NessieFormField(session.ticket("attachments.reason"), help = session.ticket("attachments.optionalReason")) {
            NessieTextArea(
                store.removalReason, { store.removalReason = it }, session.ticket("attachments.optionalReason"),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
        }
    }
}

/**
 * Puts a file on the ticket: its bytes go up first, then the upload is linked to the ticket. An
 * upload that is not linked is left to the server's own sweep of unlinked uploads.
 */
private suspend fun upload(context: Context, store: TicketStore, uri: Uri) {
    val session = store.session
    var entry = TicketUpload(uri.lastPathSegment ?: "file")
    store.uploads = store.uploads + entry
    try {
        val (name, mime) = withContext(Dispatchers.IO) { describe(context, uri) }
        entry = TicketUpload(name)
        store.uploads = store.uploads.dropLast(1) + entry
        val uploaded = session.upload(uri.toString(), name, mime)
        require(uploaded.id.isNotBlank())
        val linked = session.exchange(
            "${store.taskPath}/attachments", "POST", JSONObject().put("attachmentIds", JSONArray().put(uploaded.id)),
        )
        if (session.active()) store.attachments = linked.obj("data").rows("attachments")
        store.uploads = store.uploads - entry
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        val failed = TicketUpload(entry.name, true)
        if (session.active()) store.uploads = store.uploads.map { if (it === entry) failed else it }
    }
}

/** The system's viewer, for a file the library's preview does not draw. */
private suspend fun openElsewhere(context: Context, session: PageSession, file: JSONObject) {
    val cached = pageCacheFile(session.download(file.text("downloadPath"), file.text("filename")), context.cacheDir)
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.FileSystemFileProvider", cached)
    val type = file.text("mime").substringBefore(';').ifEmpty { "application/octet-stream" }
    val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    if (session.active()) context.openSystemChooser(intent, file.text("filename"))
}

/** Opens a file of the ticket: its picture or its pages here, anything else in the system's viewer. */
@Composable
internal fun TicketAttachmentOpen(store: TicketStore, file: JSONObject, onClose: () -> Unit) {
    val session = store.session
    val context = LocalContext.current
    val name = file.text("filename")
    val path = file.text("downloadPath")
    val kind = attachmentPreviewKind(file.text("mime"), name)
    if (kind != null) {
        ScopedAttachmentPreview(session, name, path, kind, onClose)
        return
    }
    var failed by remember(path) { mutableStateOf(false) }
    var retries by remember(path) { mutableIntStateOf(0) }
    LaunchedEffect(path, retries) {
        try {
            withContext(Dispatchers.IO) { openElsewhere(context, session, file) }
            onClose()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (session.active()) failed = true
        }
    }
    NessieSheet(name, true, onClose) {
        if (failed) {
            TicketFailure(session.ticket("attachments.downloadError", "name" to name)) { retries++ }
        } else {
            NessieSpinner()
        }
    }
}
