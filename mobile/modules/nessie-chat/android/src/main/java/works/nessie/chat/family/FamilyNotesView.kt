package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import works.nessie.family.ui.*
import works.nessie.ui.*

/** Everything read about one note. [shelf] is null while only the kept copy is shown. */
private data class FamilyNote(
    val page: DocsPage, val content: DocsContent, val shelf: FamilyNotesShelf?,
    val spaces: FamilyNotesSpaces?, val writable: Boolean,
)

/**
 * One note. It is written in the document editor, which saves as a person types; a note this app
 * cannot write back without loss is read only and says so.
 */
@Composable
internal fun FamilyNotesView(session: PageSession, noteId: String) {
    val context = LocalContext.current.applicationContext
    val handler = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    val actions = rememberActions()
    val drafts = remember(noteId) { DocsDraftStore(context, session.route, noteId) }
    var note by remember { mutableStateOf<FamilyNote?>(null) }
    var editor by remember { mutableStateOf<DocsEditorSession?>(null) }
    var held by remember { mutableStateOf<DocsDraft?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var problem by remember { mutableStateOf<String?>(null) }
    var files by remember { mutableStateOf(false) }
    var moving by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    val pen = remember(editor) { DocsWriting() }

    fun readHeld(): DocsDraft? = try {
        drafts.read()
    } catch (error: Exception) {
        problem = session.docs("held.notRead")
        null
    }
    fun edit(shown: FamilyNote, restoring: DocsDraft?) {
        held = null
        editor = DocsEditorSession(session, shown.page, shown.content, drafts, restoring)
    }
    fun gone(reason: String) {
        editor = null
        note = null
        held = null
        failure = reason
    }
    suspend fun parsed(page: DocsPage) =
        withContext(Dispatchers.Default) { DocsContent.read(page.shown?.body.orEmpty()) }

    suspend fun reload() {
        // Nothing is read over words being typed: the next save is fenced on the revision.
        if (editor?.unsaved == true) return
        if (note == null) {
            val kept = familyOptional {
                withContext(PageReadMode(cacheOnly = true)) { DocsApi.page(session, noteId) }
            }
            if (kept != null && kept.kind == "document") {
                note = FamilyNote(kept, parsed(kept), null, null, writable = false)
            }
        }
        try {
            withContext(PageReadMode(forceNetwork = true)) {
                val spaces = note?.spaces ?: session.familyNotesSpaces()
                val page = DocsApi.page(session, noteId)
                val shelf = spaces.shelf(page.spaceId)
                if (shelf == null || page.kind != "document" || page.status == "archived") {
                    gone(session.fam("notes.missing"))
                    return@withContext
                }
                val next = FamilyNote(page, parsed(page), shelf, spaces, DocsApi.canEdit(session, page))
                val current = editor
                if (current != null && (current.unsaved || current.page.revision == page.revision)) {
                    note = note?.copy(writable = next.writable)
                    return@withContext
                }
                note = next
                failure = null
                editor = null
                // Words this device still holds are offered back before anything is written over them.
                var draft = readHeld()
                if (draft != null && draft.isStoredIn(page, next.content)) {
                    drafts.clear()
                    draft = null
                }
                held = draft
                if (draft == null && next.writable && next.content.editable) edit(next, null)
            }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            if (error.accessLost && (error as? PageFailure)?.code != "HTTP_401") {
                gone(session.fam("notes.missing"))
            } else if (note?.shelf == null) {
                failure = session.fam("notes.error")
            }
        }
    }

    LaunchedEffect(noteId, actions.version) { reload() }
    InboxLive(session, "family-note:$noteId", DOCS_LIVE_INTERVAL, actions.busy != null) { actions.refresh() }
    val presence = rememberDocsPresence(session, noteId, editor != null) { actions.refresh() }
    val writing = editor
    if (writing != null) {
        // The page's `summary` is the note's first line, which the shelves show.
        LaunchedEffect(writing) {
            snapshotFlow { writing.title to writing.blocks }.drop(1).collect { (_, blocks) ->
                writing.summarise(familyNoteLine(DocsHTMLWriter.document(blocks)))
            }
        }
    }

    /** Done leaves the note. A save somebody else beat closes the editor and offers the held words. */
    val done: () -> Unit = {
        val current = editor
        if (current != null && current.beaten) {
            editor = null
            actions.refresh()
        } else {
            session.emit("back")
        }
    }
    val shown = note
    val shelf = shown?.shelf
    // What can be done with the note as a whole, behind the bar's More.
    val pageMenu = editor?.let { docsEditorActions(it, pen) }.orEmpty()
    val noteMenu = buildList {
        if (shown == null || shelf == null || actions.busy != null) return@buildList
        add(NessieMenuItem(session.fam("notes.note.files"), NessieIconName.Paperclip) { files = true })
        if (!shown.writable) return@buildList
        if (shown.spaces?.space(shelf.other) != null) {
            val icon = if (shelf.other == FamilyNotesShelf.Family) NessieIconName.Users else NessieIconName.Lock
            add(NessieMenuItem(session.fam("notes.move.to.${shelf.other.key}"), icon) { moving = true })
        }
        add(NessieMenuItem(session.fam("notes.note.remove"), NessieIconName.Trash, destructive = true) {
            removing = true
        })
    }

    NessieScreen(
        onRefresh = if (writing != null) null else {
            { actions.refresh() }
        },
        topBar = {
            NessieTopBar(
                shelf?.let { session.famShelf(it, "one") } ?: session.fam("notes.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
                overflow = listOf(pageMenu, noteMenu).filter { it.isNotEmpty() },
                primary = writing?.let { current ->
                    NessieBarAction(NessieIconName.Check, session.docs("action.done")) {
                        scope.launch { if (current.save(seal = true)) done() }
                    }
                },
            )
        },
    ) {
        if (shown == null) {
            val reason = failure
            if (reason == null) NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            else {
                NessieErrorState(reason, onRetry = { actions.refresh() })
                NessiePageMargin {
                    NessieLink(session.fam("notes.backToNotes"), { session.open(FamilyPaths.NOTES) })
                }
            }
            return@NessieScreen
        }
        if (shelf != null) {
            NessiePageMargin {
                FamText(session.famShelf(shelf, "whoOne"), FamType.Note, colour = LocalFamPalette.current.inkMuted)
            }
            (problem ?: actions.error)?.let { FamilyRefusalLine(it) }
        }
        DocsPresenceSection(session, presence.peers)
        if (writing != null) {
            key(writing) {
                // Nobody has named the note yet: "New note" stands there as a hint, and writing takes its place.
                val hint = session.fam("notes.untitled")
                var unnamed by remember { mutableStateOf(true) }
                DocsEditorContent(writing, done, pen) {
                    FamTitleField(
                        if (unnamed && writing.title == hint) "" else writing.title,
                        { typed ->
                            unnamed = typed.isEmpty()
                            writing.rename(typed.ifEmpty { hint })
                        },
                        hint, label = session.docs("field.title"),
                    )
                }
            }
        } else {
            held?.let { draft ->
                DocsDraftOffer(
                    session, draft, shown.page, restorable = shown.writable,
                    restore = { edit(shown, draft) },
                    discard = {
                        try {
                            drafts.clear()
                            held = null
                            if (shown.writable && shown.content.editable) edit(shown, null)
                        } catch (error: Exception) {
                            problem = session.docs("error.actionFailed")
                        }
                    },
                )
            }
            NessiePageMargin { NessieCardHeader(shown.page.title) }
            if (!shown.content.editable && shown.writable && held == null) {
                DocsLossyNotice(session) { edit(shown, null) }
            }
            NessiePageMargin {
                DocsBlocks(session, shown.content.blocks) { destination ->
                    when (destination) {
                        is DocsDestination.Address -> session.open(destination.path)
                        is DocsDestination.External -> if (!session.follow(destination.href)) {
                            runCatching { handler.openUri(destination.href) }
                                .onFailure { problem = session.docs("error.actionFailed") }
                        }
                        is DocsDestination.CreatePage -> Unit
                    }
                }
            }
        }
    }

    if (files) FamilyNotesFiles(session, noteId, shown?.writable == true) { files = false }
    val other = shelf?.other ?: FamilyNotesShelf.Family
    val title = editor?.title ?: shown?.page?.title.orEmpty()
    NessieConfirm(
        isPresented = moving,
        title = session.fam("notes.move.title.${other.key}"),
        confirmTitle = session.fam("notes.move.confirm.${other.key}"),
        cancelTitle = session.fam("notes.move.cancel"),
        message = session.fam("notes.move.body.${other.key}", "note" to title),
        destructive = false,
        onConfirm = {
            val target = shown?.spaces?.space(other) ?: return@NessieConfirm
            actions.submit("family-note-move", session.fam("notes.move.failed")) {
                // Leave nothing typed behind on the shelf the note is leaving.
                check(editor?.save(seal = true) != false)
                DocsApi.transfer(session, "move", listOf(noteId), target, "")
                session.emit("back")
            }
        },
        onDismiss = { moving = false },
    )
    NessieConfirm(
        isPresented = removing,
        title = session.fam("notes.remove.title", "note" to title),
        confirmTitle = session.fam("notes.remove.confirm"),
        cancelTitle = session.fam("notes.remove.cancel"),
        message = session.fam("notes.remove.body.${(shelf ?: FamilyNotesShelf.Mine).key}"),
        onConfirm = {
            actions.submit("family-note-remove", session.fam("notes.remove.failed")) {
                editor?.save()
                DocsApi.delete(session, noteId)
                session.emit("back")
            }
        },
        onDismiss = { removing = false },
    )
}
