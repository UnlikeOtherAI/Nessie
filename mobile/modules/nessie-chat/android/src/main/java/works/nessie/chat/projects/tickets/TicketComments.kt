package works.nessie.chat

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Log
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val LIMIT = 20_000
private const val MAX_FILES = 10

/** A file chosen for a comment: its bytes are up, and it is linked when the comment posts. */
internal class StagedFile(val id: String, val name: String)

/**
 * The ticket's discussion, oldest first, with the composer last (ui.md §5.6). Edit and Delete are
 * offered only where the server said this viewer may; a comment on a ticket that mirrors a connected
 * board is told where it goes.
 */
@Composable
internal fun TicketCommentsSection(store: TicketStore) {
    val session = store.session
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var draft by remember { mutableStateOf("") }
    val staged = store.staged
    var editing by remember { mutableStateOf<JSONObject?>(null) }
    var editingText by remember { mutableStateOf("") }
    var deleting by remember { mutableStateOf<JSONObject?>(null) }
    var opened by remember { mutableStateOf<JSONObject?>(null) }
    var owner by remember { mutableStateOf<String?>(null) }
    val external = store.held.obj("externalLink")
    val mirrored = external.text("sourceId").isNotEmpty()
    val idle = !store.writing
    val fail = session.ticket("attachments.uploadFailed")
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        store.actions.submit("ticket-stage", fail) {
            uris.take(MAX_FILES - staged.size).forEach { store.staged = store.staged + stage(context, store, it) }
        }
    }
    // Whose account at the provider a comment is posted under.
    LaunchedEffect(external.text("sourceId")) {
        val source = external.text("sourceId")
        owner = if (source.isEmpty() || external.text("writeMode") == "read_only") null else try {
            val read = session.projObj("${store.projectPath}/sources/${segment(source)}")
            read.text("connectionOwnerDisplayName")
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            // The sentence goes on naming "the connection owner"; the name is a nicety, not the fact.
            Log.w("NessieProjects", "A source's owner was not read", error)
            null
        }
    }
    // Files chosen for a comment that was never posted are taken out of storage again.
    DisposableEffect(Unit) {
        onDispose { store.staged.forEach { store.later { discard(session, it.id) } } }
    }

    NessieSection(
        title = session.proj("comments.title"), footer = audience(session, external, owner).takeIf { mirrored },
    ) {
        if ("comments" in store.failures && store.comments.isEmpty()) {
            TicketFailure(session.ticket("comments.loadError")) { scope.launch { store.readComments() } }
        }
        if (store.comments.isEmpty() && store.commentsUnread) NessieSpinner()
        else if (store.comments.isEmpty() && "comments" !in store.failures) {
            NessieListRow(session.proj("comments.empty"), leading = NessieRowLeading.Icon(NessieIconName.Message))
        }
        store.comments.forEach { comment ->
            if (comment == editing) {
                TicketCommentEdit(store, comment, editingText, { editingText = it }) { editing = null }
            } else {
                TicketCommentRow(
                    store, comment, mirrored, onEdit = {
                        editingText = comment.text("body")
                        editing = comment
                    },
                    onDelete = { deleting = comment }, opened = { opened = it },
                )
            }
        }
        if (store.commentsNext != null) {
            NessieLoadMore(
                NessiePagingState.More, onClick = { scope.launch { store.readComments(older = true) } },
                title = session.ticket("comments.showMore"),
            )
        }
        if (store.editable) {
            TicketCommentComposer(store, draft, { draft = it.take(LIMIT) }, { picker.launch(arrayOf("*/*")) }) {
                draft = ""
                store.staged = emptyList()
            }
        } else {
            NessieListRow(session.ticket("comments.readOnly"), leading = NessieRowLeading.Icon(NessieIconName.Lock))
        }
    }
    deleting?.let { comment ->
        NessieConfirm(
            isPresented = true, title = session.ticket("comments.deleteTitle"),
            confirmTitle = session.ticket("comments.delete"), cancelTitle = session.ticket("comments.cancel"),
            message = session.ticket("comments.deleteBody"),
            onConfirm = {
                deleting = null
                store.change(session.ticket("comments.deleteError")) { store.deleteComment(comment.id) }
            },
            onDismiss = { deleting = null },
        )
    }
    opened?.let { file -> TicketAttachmentOpen(store, file) { opened = null } }
}

/** One comment: who, when, what, and Edit or Delete where the server said this viewer may. */
@Composable
private fun TicketCommentRow(
    store: TicketStore, comment: JSONObject, mirrored: Boolean,
    onEdit: () -> Unit, onDelete: () -> Unit, opened: (JSONObject) -> Unit,
) {
    val session = store.session
    val idle = !store.writing
    val author = comment.obj("author")
    val kind = author.text("kind")
    val items = buildList {
        if (comment.optBoolean("viewerCanEdit") && store.editable) {
            add(
                NessieMenuItem(
                    session.ticket("comments.edit"), icon = NessieIconName.Pencil, enabled = idle, onClick = onEdit,
                ),
            )
        }
        if (comment.optBoolean("viewerCanDelete") && store.editable) {
            add(
                NessieMenuItem(
                    session.ticket("comments.delete"), icon = NessieIconName.Trash, destructive = true,
                    enabled = idle, onClick = onDelete,
                ),
            )
        }
    }
    val name = authorName(session, store, comment)
    val muted = NessieColorRole.InkSubtle
    val caption = NessieTextRole.Caption
    Row(Modifier.padding(NessieSpace.s16)) {
        NessieAvatar(
            name, icon = when (kind) {
                "agent" -> NessieIconName.Bot
                "external" -> NessieIconName.Globe
                else -> null
            },
            size = NessieAvatarSize.Sm,
            shape = if (kind == "agent") NessieAvatarShape.Tile else NessieAvatarShape.Circle,
        )
        Column(Modifier.weight(1f).padding(start = NessieSpace.s12)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    NessieText(name, role = NessieTextRole.LabelStrong)
                    val line = listOf(
                        session.projAgo(comment.text("createdAt")),
                        session.ticket("comments.edited").takeIf { comment.text("editedAt").isNotEmpty() },
                        session.ticket("comments.nessieOnly").takeIf { mirrored && comment.isNull("external") },
                    ).filterNotNull().filter(String::isNotBlank).joinToString(" · ")
                    if (line.isNotBlank()) NessieText(line, role = caption, color = muted)
                }
                if (items.isNotEmpty()) TicketRowMenu(session.ticket("comments.actions"), listOf(items))
            }
            TicketMarkdown(store, comment.text("body"))
            comment.rows("attachments").filter { !it.optBoolean("inline") }.forEach { file ->
                TicketCommentFile(store, file, opened)
            }
        }
    }
}

/** A comment's file, not the ones shown inside its words. */
@Composable
private fun TicketCommentFile(store: TicketStore, file: JSONObject, opened: (JSONObject) -> Unit) {
    val size = attachmentSize(LocalContext.current, store.session.copy, file.text("sizeBytes").toLongOrNull() ?: 0)
    NessieAttachmentPill(
        file.text("filename"), detail = size, icon = ticketFileIcon(file.text("mime"), file.text("filename")),
        onClick = { opened(file) },
    )
}

/** The small menu a row's actions sit behind, in one or more groups. */
@Composable
internal fun TicketRowMenu(label: String, sections: List<List<NessieMenuItem>>) {
    NessieMenu(sections, label = label) { NessieIconButton(NessieIconName.Ellipsis, label, onClick = {}) }
}

/** Changing a comment: its words, with Cancel and Save. */
@Composable
private fun TicketCommentEdit(
    store: TicketStore, comment: JSONObject, text: String, set: (String) -> Unit, done: () -> Unit,
) {
    val session = store.session
    val idle = !store.writing
    Column(Modifier.padding(NessieSpace.s16)) {
        val label = session.ticket("comments.editComment")
        NessieFormField(label) { NessieTextArea(text, set, label, minLines = 2, maxLines = 8, enabled = idle) }
        NessieButtonRow {
            NessieButton(session.ticket("comments.cancel"), done, size = NessieButtonSize.Compact)
            NessieButton(
                session.ticket("comments.save"), onClick = {
                    store.change(session.ticket("comments.saveError")) {
                        store.saveComment(comment.id, text.trim())
                        done()
                    }
                }, variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact,
                isLoading = !idle, enabled = text.isNotBlank() && idle,
            )
        }
    }
}

/** Writing a comment: its words, the files chosen for it, and Post. */
@Composable
private fun TicketCommentComposer(
    store: TicketStore, draft: String, set: (String) -> Unit, attach: () -> Unit, posted: () -> Unit,
) {
    val session = store.session
    val idle = !store.writing
    val staged = store.staged
    Column(Modifier.padding(NessieSpace.s16)) {
        val placeholder = session.proj("comments.writePlaceholder")
        NessieTextArea(draft, set, placeholder, minLines = 2, maxLines = 8, enabled = idle)
        staged.forEach { file ->
            NessieAttachmentPill(
                file.name, onRemove = {
                    store.staged = staged - file
                    store.later { discard(session, file.id) }
                },
            )
        }
        NessieButtonRow {
            NessieButton(
                session.ticket("comments.attach"), attach, icon = NessieIconName.Paperclip,
                size = NessieButtonSize.Compact, enabled = idle && staged.size < MAX_FILES,
            )
            NessieButton(
                session.ticket("comments.post"), onClick = {
                    store.change(session.proj("comments.postError")) {
                        store.postComment(draft.trim(), staged.map { it.id })
                        posted()
                    }
                }, variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact, isLoading = !idle,
                enabled = draft.isNotBlank() && idle,
            )
        }
    }
}

private fun authorName(session: PageSession, store: TicketStore, comment: JSONObject): String {
    val author = comment.obj("author")
    return when (author.text("kind")) {
        "user" -> store.name(author.text("userId"))
        "agent" -> store.name(author.text("agentId"))
        "delegated" -> TicketWorkWords.delegatedName(session, author.obj("owner"))
        "external" -> author.text("displayName") + " · " + ticketProvider(author.text("provider"))
        else -> session.proj("comments.person")
    }
}

/** Where a comment made here goes, on a ticket that mirrors a connected board. */
private fun audience(session: PageSession, external: JSONObject, owner: String?): String {
    val provider = ticketProvider(external.text("provider"))
    if (external.text("writeMode") == "read_only") {
        return session.ticket("comments.readOnlyAudience", "provider" to provider)
    }
    return session.ticket(
        "comments.writeAudience", "provider" to provider,
        "owner" to (owner ?: session.ticket("comments.connectionOwner")),
    )
}

/** Puts a chosen file's bytes up, ready to be linked to the comment that posts. */
private suspend fun stage(context: Context, store: TicketStore, uri: Uri): StagedFile {
    val name = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    }?.substringAfterLast('/')?.takeIf(String::isNotBlank) ?: uri.lastPathSegment ?: "file"
    val mime = context.contentResolver.getType(uri)?.substringBefore(';')?.ifEmpty { null }
        ?: "application/octet-stream"
    val uploaded = store.session.upload(uri.toString(), name, mime)
    require(uploaded.id.isNotBlank())
    return StagedFile(uploaded.id, name)
}

/** An upload nobody linked is taken out of storage again. */
private suspend fun discard(session: PageSession, id: String) {
    try {
        session.exchange("/api/attachments/${segment(id)}", "DELETE")
    } catch (cancelled: kotlinx.coroutines.CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        // Nothing here can retry it; the server sweeps unlinked uploads on its own.
        Log.w("NessieProjects", "An unposted comment file was not removed", error)
    }
}

/** Posts a comment with the files chosen for it; the answer is the comment as it stands. */
internal suspend fun TicketStore.postComment(body: String, attachments: List<String>) {
    val comment = JSONObject().put("body", body)
    if (attachments.isNotEmpty()) comment.put("attachmentIds", JSONArray(attachments))
    takeComment(session.exchange("$taskPath/comments", "POST", comment).obj("data"))
}

internal suspend fun TicketStore.saveComment(id: String, body: String) {
    val saved = session.exchange("$taskPath/comments/${segment(id)}", "PATCH", JSONObject().put("body", body))
    takeComment(saved.obj("data"))
}

internal suspend fun TicketStore.deleteComment(id: String) {
    session.exchange("$taskPath/comments/${segment(id)}", "DELETE")
    comments = comments.filterNot { it.id == id }
    reread()
}

/** Puts a changed or new comment where it belongs: its own place, or the end of the thread. */
private fun TicketStore.takeComment(comment: JSONObject) {
    comments = if (comments.any { it.id == comment.id }) comments.map { if (it.id == comment.id) comment else it }
    else comments + comment
    changed()
}
