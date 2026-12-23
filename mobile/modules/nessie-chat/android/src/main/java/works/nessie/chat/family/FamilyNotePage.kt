package works.nessie.chat

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private data class FamilyNoteDraft(val title: String, val text: String)

/** One note as it was read, and what has been typed into it since. */
@Stable
private class FamilyNoteState(private val session: PageSession, private val pageId: String) {
    val path = "/api/v1/knowledge/pages/${segment(pageId)}"

    var spaces by mutableStateOf<FamilyNotes.Spaces?>(null)
    var shelf by mutableStateOf<FamilyNotes.Shelf?>(null)
    var loaded by mutableStateOf(false)
    var failed by mutableStateOf(false)
    var missing by mutableStateOf(false)

    /** The app's editor can hold everything in it. */
    var editable by mutableStateOf(false)

    /** The note is stored as rich text blocks, and is written back as them. */
    private var rich = true
    var draft by mutableStateOf(FamilyNoteDraft("", ""))
    var saved by mutableStateOf(FamilyNoteDraft("", ""))
    private var readAt: Long? = null
    var status by mutableStateOf(NessieSaveState.Idle)
    private var saving = false

    val name: String get() = draft.title.ifEmpty { session.fam("notes.untitled") }
    val other: FamilyNotes.Shelf
        get() = if (shelf == FamilyNotes.Shelf.Family) FamilyNotes.Shelf.Mine else FamilyNotes.Shelf.Family

    /** Something was saved on this visit, or waits to be: leaving seals it as a version. */
    val unsealed: Boolean get() = editable && (draft != saved || status == NessieSaveState.Saved)

    suspend fun load() {
        try {
            val (page, shelves) = coroutineScope {
                val shelves = async { FamilyNotes.spaces(session) }
                session.projObj(path) to shelves.await()
            }
            if (page.id.isEmpty() || page.text("status") == "archived" || page.text("deletedAt").isNotEmpty()) {
                missing = true
                return
            }
            val latest = page.obj("latestVersion").text("body")
            val stored = latest.ifEmpty { page.obj("publishedVersion").text("body") }
            rich = stored.isEmpty() || FamilyNoteText.isHtml(stored)
            // A note made a moment ago is called "New note": its name is asked for, not typed over.
            val given = page.text("title")
            val read = FamilyNoteDraft(
                if (given == session.fam("notes.untitled")) "" else given,
                if (rich) FamilyNoteText.markdown(stored) else stored)
            draft = read
            saved = read
            readAt = revision(page)
            status = NessieSaveState.Idle
            spaces = shelves
            shelf = shelves.shelf(page.text("spaceId"))
            editable = !page.optBoolean("publishedReadOnly") && (!rich || FamilyNoteText.editable(stored))
            missing = false
            failed = false
            loaded = true
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if ((error as? PageFailure)?.code == "HTTP_404") missing = true else if (!loaded) failed = true
        }
    }

    private fun revision(page: JSONObject): Long? =
        (page.opt("revision") as? Number)?.toLong() ?: readAt

    /**
     * The whole note with the revision last read. A note nobody has named keeps the name it was
     * made with, so what is written under it is saved all the same. True when the server holds
     * something newer and the note has to be read again.
     */
    suspend fun save(sealing: Boolean): Boolean {
        if (!loaded || !editable || saving) return false
        val sent = draft
        if (sent == saved && !(sealing && status == NessieSaveState.Saved)) return false
        saving = true
        status = NessieSaveState.Saving
        val body = JSONObject()
            .put("title", sent.title.trim().ifEmpty { session.fam("notes.untitled") })
            .put("body", if (rich) FamilyNoteText.html(sent.text) else sent.text)
            .put("version", sealing)
            .put("summary", FamilyNoteText.line(sent.text) ?: JSONObject.NULL)
        try {
            val answer = session.exchange(path, "PATCH", body, ifMatch = readAt?.toString()).obj("data")
            readAt = revision(answer)
            saved = sent
            status = NessieSaveState.Saved
            return false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            // Somebody else's change got there first: what the server holds replaces what was typed.
            val beaten = (error as? PageFailure)?.detail?.text("code") == "KNOWLEDGE_PAGE_REVISION_CONFLICT"
            if (!beaten) status = NessieSaveState.Failed
            return beaten
        } finally {
            saving = false
        }
    }

    suspend fun move(): Boolean {
        val target = spaces?.id(other) ?: return false
        save(sealing = false)
        return familyTry {
            session.post("/api/v1/knowledge/transfers", JSONObject()
                .put("acknowledged", true).put("operation", "move").put("pageIds", JSONArray(listOf(pageId)))
                .put("target", JSONObject().put("parentPageId", JSONObject.NULL).put("spaceId", target)))
        }
    }

    suspend fun remove(): Boolean = familyTry { session.exchange(path, "DELETE") }
}

/**
 * `/family/notes/:id` — one note: its title on top and its text below, saved as it is typed and
 * sealed as a version when the person leaves, exactly as a document saves elsewhere. Each save
 * names the revision it was read at; a save another change beat reloads the note. Move puts it on
 * the other shelf, and Remove asks first.
 */
@Composable
internal fun FamilyNotePage(session: PageSession, pageId: String) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    val note = remember(session.route.owner, pageId) { FamilyNoteState(session, pageId) }
    val editor = rememberNessieRichTextState()
    var confirmMove by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }
    val pushed = LocalFamilyPushed.current

    LaunchedEffect(note, actions.version) { note.load() }
    // Saved once typing rests: sooner for the title, which is one short line.
    LaunchedEffect(note, note.draft) {
        if (!note.editable || note.draft == note.saved) return@LaunchedEffect
        delay(if (note.draft.title != note.saved.title) 800 else 2000)
        if (note.save(sealing = false)) actions.refresh()
    }
    // Leaving seals what was saved; the screen goes once the note has been sent.
    val leave: () -> Unit = {
        scope.launch {
            note.save(sealing = true)
            session.emit("back")
        }
    }
    BackHandler(enabled = LocalPagePresented.current && pushed && note.unsealed, onBack = leave)

    val shelf = note.shelf
    val manage = buildList {
        if (shelf == null || !note.loaded) return@buildList
        if (note.spaces?.id(note.other) != null) {
            add(NessieMenuItem(session.fam("notes.move.to.${note.other.key}"), NessieIconName.Folder) { confirmMove = true })
        }
        add(NessieMenuItem(session.fam("notes.note.remove"), NessieIconName.Trash, destructive = true) {
            confirmRemove = true
        })
    }
    val labels = emailEditorLabels(session)
    NessieScreen(
        topBar = {
            NessieTopBar(
                session.fam("notes.title"),
                leading = if (pushed) NessieBarLeading.Back(leave) else null,
                overflow = if (manage.isEmpty()) emptyList() else listOf(manage),
            )
        },
        floating = if (note.loaded && note.editable && editor.isFocused) ({ NessieRichTextBar(editor, labels) }) else null,
    ) {
        when {
            note.missing -> NessieEmptyState(session.fam("notes.missing"), icon = NessieIconName.Note) {
                NessieButton(session.fam("notes.backToNotes"), { session.emit("back") })
            }
            !note.loaded && note.failed -> NessieErrorState(session.fam("notes.error"), onRetry = {
                note.failed = false
                actions.refresh()
            })
            !note.loaded -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            else -> {
                if (shelf != null) {
                    NessiePageMargin {
                        NessieText(
                            session.fam("notes.shelf.${shelf.key}.whoOne"), role = NessieTextRole.Footnote,
                            color = NessieColorRole.InkMuted)
                    }
                }
                refusal?.let { FamilyRefusalLine(it) }
                if (note.editable) {
                    NessiePageMargin {
                        NessieTextField(
                            note.draft.title, { note.draft = note.draft.copy(title = it) }, session.fam("notes.untitled"))
                    }
                    NessiePageMargin {
                        NessieRichTextEditor(
                            note.draft.text, { note.draft = note.draft.copy(text = it) }, session.fam("notes.title"), labels,
                            style = NessieRichTextStyle.Page, state = editor)
                    }
                    NessiePageMargin {
                        NessieSaveStatus(note.status, onRetry = {
                            scope.launch { if (note.save(sealing = false)) actions.refresh() }
                        })
                    }
                } else {
                    FamilyStack {
                        NessieText(note.name, role = NessieTextRole.Title)
                        NessieNotice(session.fam("app.notes.readOnly"), tone = NessieTone.Info)
                        TranscriptText(session, note.draft.text)
                    }
                }
            }
        }
    }
    NessieConfirm(
        confirmMove, session.fam("notes.move.title.${note.other.key}"), session.fam("notes.move.confirm.${note.other.key}"),
        session.fam("notes.move.cancel"),
        onConfirm = {
            confirmMove = false
            refusal = null
            scope.launch { if (note.move()) actions.refresh() else refusal = session.fam("notes.move.failed") }
        },
        onDismiss = { confirmMove = false },
        message = session.fam("notes.move.body.${note.other.key}", "note" to note.name),
        destructive = false,
    )
    NessieConfirm(
        confirmRemove, session.fam("notes.remove.title", "note" to note.name), session.fam("notes.remove.confirm"),
        session.fam("notes.remove.cancel"),
        onConfirm = {
            confirmRemove = false
            refusal = null
            scope.launch { if (note.remove()) session.emit("back") else refusal = session.fam("notes.remove.failed") }
        },
        onDismiss = { confirmRemove = false },
        message = session.fam("notes.remove.body.${(shelf ?: FamilyNotes.Shelf.Mine).key}"),
    )
}
