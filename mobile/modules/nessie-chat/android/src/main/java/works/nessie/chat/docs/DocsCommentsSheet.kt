package works.nessie.chat

import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private const val THUMBS_UP = "\uD83D\uDC4D"

/** What the composer is doing: a new comment, an answer to a thread, or a rewrite of one. */
private class DocsCommentDraft(val replyTo: String = "", val editing: String = "")

/**
 * The discussion on a page: comments, and the notes made on passages, each with its replies. [writable] is whether
 * this person may resolve a thread, as whoever may write the page does. With [thread] it is one note, opened from
 * the words it was made on; [close] runs once that note is deleted. [changed] runs after something was written.
 */
@Composable
internal fun DocsComments(
    session: PageSession, page: DocsPage, writable: Boolean, thread: String = "", close: () -> Unit = {},
    changed: () -> Unit = {},
) {
    val pageId = page.id
    val scope = rememberCoroutineScope()
    var threads by remember { mutableStateOf<List<JSONObject>?>(null) }
    var names by remember { mutableStateOf(DocsNames()) }
    // The comments of an archived project are only read.
    var archived by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    var draft by remember { mutableStateOf(DocsCommentDraft()) }
    var deleting by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    // The comment the emoji picker is choosing a reaction for.
    var reacting by remember { mutableStateOf<String?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }

    suspend fun load() {
        try {
            val isFirst = threads == null
            if (isFirst) {
                names = DocsNames.load(session)
                archived = DocsApi.isArchived(session, page)
            }
            val found = DocsApi.annotations(session, pageId).filter { thread.isEmpty() || it.id == thread }
            threads = found
            // The note that was opened is gone, so there is nothing left to show.
            if (thread.isNotEmpty() && !isFirst && found.isEmpty()) close()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            failure = error.refusal(session.docs("error.documentLoad"))
        }
    }

    /** Sends one change and reads the threads again, so what is shown is what the server holds. */
    fun write(done: () -> Unit = {}, change: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            try {
                change()
                failure = null
                done()
                changed()
                load()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                failure = error.refusal(session.docs("error.actionFailed"))
            } finally {
                busy = false
            }
        }
    }

    fun reset() {
        text = ""
        draft = DocsCommentDraft()
    }

    fun menu(item: JSONObject, root: JSONObject): List<NessieMenuItem> = buildList {
        add(NessieMenuItem(session.docs("comments.thumbsUp"), NessieIconName.ThumbsUp) {
            write { DocsApi.react(session, item.id, THUMBS_UP) }
        })
        add(NessieMenuItem(session.docs("comments.addReaction"), NessieIconName.Smile) { reacting = item.id })
        add(NessieMenuItem(session.docs("comments.reply"), NessieIconName.Reply) {
            text = ""
            draft = DocsCommentDraft(replyTo = root.id)
        })
        if (writable && item.id == root.id) {
            val resolved = root.text("state") == "resolved"
            val title = session.docs(if (resolved) "comments.reopen" else "comments.resolve")
            add(NessieMenuItem(title, NessieIconName.Check) {
                write { DocsApi.setResolved(session, root.id, !resolved) }
            })
        }
        if (item.text("authorType") == "user" && item.text("authorId") == session.route.user) {
            add(NessieMenuItem(session.docs("action.edit"), NessieIconName.Pencil) {
                draft = DocsCommentDraft(editing = item.id)
                text = item.text("body")
            })
            add(NessieMenuItem(session.docs("action.delete"), NessieIconName.Trash, destructive = true) {
                deleting = item.id
            })
        }
    }

    LaunchedEffect(pageId) { load() }

    failure?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    val found = threads
    if (found == null) {
        if (failure == null) NessieSkeleton(variant = NessieSkeletonVariant.List)
        return
    }
    if (found.isEmpty()) NessieEmptyState(session.docs("comments.none"), icon = NessieIconName.Message)
    for (root in found) {
        for (item in listOf(root) + root.rows("replies")) {
            key(item.id) {
                DocsComment(
                    session, names, item, isRoot = item.id == root.id,
                    menu = if (archived) emptyList() else menu(item, root),
                ) { emoji -> if (!archived) write { DocsApi.react(session, item.id, emoji) } }
            }
        }
        NessieDivider()
    }
    // The thread the next words answer: the one that was chosen, or the only one there is.
    val answered = draft.replyTo.ifEmpty { thread }
    if (!archived) NessiePageMargin {
        NessieComposer(
            value = text,
            onValueChange = { text = it },
            placeholder = session.docs(if (answered.isEmpty()) "comments.add" else "comments.writeReply"),
            onSend = {
                val body = text.trim()
                if (body.isNotEmpty()) {
                    val current = draft
                    write(done = ::reset) {
                        when {
                            current.editing.isNotEmpty() -> DocsApi.editComment(session, current.editing, body)
                            answered.isNotEmpty() -> DocsApi.reply(session, answered, body)
                            else -> DocsApi.comment(session, pageId, body)
                        }
                    }
                }
            },
            isBusy = busy,
            leading = if (draft.replyTo.isEmpty() && draft.editing.isEmpty()) {
                null
            } else {
                NessieBarAction(NessieIconName.Close, session.docs("action.cancel"), onClick = ::reset)
            },
        )
    }
    reacting?.let { id ->
        ConversationEmojiPicker(session.copy, busy, { reacting = null }, reaction = true) { emoji ->
            reacting = null
            write { DocsApi.react(session, id, emoji) }
        }
    }
    NessieConfirm(
        isPresented = deleting != null,
        title = session.docs("comments.deleteTitle"),
        message = session.docs("comments.deleteBody"),
        confirmTitle = session.docs("action.delete"),
        cancelTitle = session.docs("action.cancel"),
        // The dialog is dismissed before it confirms, so the id is taken as it is drawn.
        onConfirm = deleting.let { id -> { if (id != null) write { DocsApi.deleteComment(session, id) } } },
        onDismiss = { deleting = null },
    )
}

@Composable
private fun DocsComment(
    session: PageSession, names: DocsNames, item: JSONObject, isRoot: Boolean, menu: List<NessieMenuItem>,
    react: (String) -> Unit,
) {
    val kind = item.text("authorType")
    val author = names.name(session, kind, item.text("authorId"))
    val notes = listOfNotNull(
        session.docs("comments.edited").takeIf { item.text("editedAt").isNotEmpty() },
        session.docs("comments.resolved").takeIf { isRoot && item.text("state") == "resolved" },
    ).joinToString(" · ")
    val all = item.rows("reactions")
    val reactions = all.groupBy { it.text("emoji") }.map { (emoji, same) ->
        NessieReaction(emoji, same.size, same.any { it.text("userId") == session.route.user })
    }
    val quote = item.obj("anchor").text("quote")
    NessieMessageRow(
        author = author,
        time = session.copy.date(item.text("createdAt")),
        avatar = {
            NessieAvatar(
                author, size = NessieAvatarSize.Sm,
                shape = if (kind == "agent") NessieAvatarShape.Tile else NessieAvatarShape.Circle,
            )
        },
        modifier = if (isRoot) Modifier else Modifier.padding(start = NessieSpace.s32),
        tag = session.docs("comments.agent").takeIf { kind == "agent" },
        note = notes.ifEmpty { null },
        reactions = reactions,
        menu = if (menu.isEmpty()) emptyList() else listOf(menu),
        onReact = { react(it.emoji) },
    ) {
        if (isRoot && quote.isNotEmpty()) {
            val gone = if (item.optBoolean("orphaned")) " " + session.docs("comments.orphaned") else ""
            NessieText("“$quote”$gone", role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
        }
        NessieText(item.text("body"), role = NessieTextRole.Body)
    }
}
