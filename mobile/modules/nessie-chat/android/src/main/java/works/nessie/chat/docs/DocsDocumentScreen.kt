package works.nessie.chat

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalUriHandler
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** What a document says about itself above its body, then the body drawn from what is stored. */
@Composable
internal fun DocsReaderContent(
    session: PageSession, page: DocsPage, content: DocsContent, writable: Boolean,
    /** Counts up whenever a comment was written, which may be one on a note. */
    discussed: Int,
    open: (DocsDestination) -> Unit,
    /** Set when a save from here would not keep the document whole, so an edit is asked about first. */
    edit: (() -> Unit)? = null,
) {
    NessiePageMargin {
        NessieCardHeader(
            page.title, Modifier.fillMaxWidth(), status = session.docs("status." + page.status), tone = page.tone,
        )
    }
    if (page.labels.isNotEmpty()) {
        Row(
            Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = NessieSpace.s16),
            horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            for (label in page.labels) NessiePill(label, tone = NessieTone.Neutral)
        }
    }
    if (page.summary.isNotEmpty()) NessiePageMargin { NessieNotice(page.summary, tone = NessieTone.Info) }
    edit?.let { DocsLossyNotice(session, it) }
    if (content.blocks.isEmpty()) {
        NessieEmptyState(
            session.docs(if (page.kind == "document") "state.noContent" else "state.cannotOpen"),
            icon = NessieIconName.Document,
        )
    } else {
        val blocks = remember(content, page) { DocsCitations.linked(content.blocks, page.value.obj("metadata")) }
        NessiePageMargin {
            // Only rich text takes notes, and what another team published is read without them, as on the web.
            if (content.source == DocsContent.Source.Html && !page.publishedReadOnly) {
                DocsNotesReader(session, page, blocks, writable, discussed, open)
            } else {
                DocsBlocks(session, blocks, open = open)
            }
        }
    }
}

/** A document at its own address: read as it is stored, and edited when nothing of it would be lost. */
@Composable
internal fun DocsDocumentPage(session: PageSession, opened: DocsPage) {
    val handler = LocalUriHandler.current
    val scope = rememberCoroutineScope()
    var document by remember(opened) { mutableStateOf(opened) }
    var writable by remember { mutableStateOf(false) }
    var editor by remember { mutableStateOf<DocsEditorSession?>(null) }
    val context = LocalContext.current.applicationContext
    val drafts = remember(opened.id) { DocsDraftStore(context, session.route, opened.id) }
    var unreadable by remember { mutableStateOf(false) }
    fun readHeld(): DocsDraft? = try {
        drafts.read()
    } catch (error: Exception) {
        unreadable = true
        null
    }
    // Read before the first frame, so Edit is never offered over words still waiting for an answer.
    var held by remember(opened.id) { mutableStateOf(readHeld()) }
    val acting = remember { DocsActionState() }
    var failure by remember { mutableStateOf<String?>(null) }
    // Set once the server says this person may no longer see the page.
    var lost by remember { mutableStateOf(false) }
    val body = document.shown?.body.orEmpty()
    val content by produceState<DocsContent?>(null, body) {
        value = withContext(Dispatchers.Default) { DocsContent.read(body) }
    }
    LaunchedEffect(document.id, document.publishedReadOnly) {
        try {
            writable = DocsApi.canEdit(session, document)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            failure = error.refusal(session.docs("error.documentLoad"))
        }
    }
    fun attempt(run: suspend () -> Unit) {
        scope.launch {
            try {
                failure = null
                run()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                failure = error.refusal(session.docs("error.actionFailed"))
            }
        }
    }
    fun reload() = attempt {
        try {
            document = withContext(PageReadMode(forceNetwork = true)) { DocsApi.page(session, document.id) }
            lost = false
        } catch (error: PageFailure) {
            if (!error.accessLost || error.code == "HTTP_401") throw error
            lost = true
        }
    }
    var discussed by remember(opened.id) { mutableIntStateOf(0) }
    // The title of an unwritten wikilink that was tapped.
    var creating by remember(opened.id) { mutableStateOf<String?>(null) }
    val open: (DocsDestination) -> Unit = { destination ->
        when (destination) {
            is DocsDestination.Address -> session.open(destination.path)
            is DocsDestination.External -> if (!session.follow(destination.href)) {
                runCatching { handler.openUri(destination.href) }
                    .onFailure { failure = session.docs("error.actionFailed") }
            }
            is DocsDestination.CreatePage -> creating = destination.title
        }
    }
    // Leaving the editor shows the document as the server now holds it.
    val done: () -> Unit = {
        val editing = editor
        if (editing != null) {
            document = editing.page
            held = readHeld()
            editor = null
            if (editing.beaten) reload()
        }
    }
    fun edit(shown: DocsContent, restoring: DocsDraft?) {
        held = null
        editor = DocsEditorSession(session, document, shown, drafts, restoring)
    }
    // An empty document has nothing to read, so the first sight of it opens where a person who may write can start.
    var met by remember(opened.id) { mutableStateOf(false) }
    LaunchedEffect(writable, content) {
        val shown = content
        if (met || !writable || shown == null) return@LaunchedEffect
        met = true
        val writes = document.kind == "document" && shown.editable && shown.blocks.isEmpty()
        if (writes && held == null && editor == null) edit(shown, null)
    }
    // Held words the server has sent back are no longer only here.
    LaunchedEffect(document, editor) {
        if (editor != null || document.kind != "document") return@LaunchedEffect
        val draft = readHeld() ?: run {
            held = null
            return@LaunchedEffect
        }
        val stored = withContext(Dispatchers.Default) { draft.isStoredIn(document, DocsContent.read(body)) }
        if (stored) {
            try {
                drafts.clear()
                held = null
            } catch (error: Exception) {
                failure = session.docs("error.actionFailed")
            }
        } else {
            held = draft
        }
    }
    val editing = editor
    val parsed = content
    // A change made elsewhere waits while words are being typed here.
    InboxLive(session, "docs-document:${document.id}", DOCS_LIVE_INTERVAL, editing != null) { reload() }
    // What another person saved is read now, but never over words being typed here.
    val presence = rememberDocsPresence(session, document.id, editing != null) { if (editor == null) reload() }
    val mayTell = rememberMayTellAgents(session, document.spaceId)
    val menu = if (editing != null || parsed == null || lost) {
        emptyList()
    } else {
        docsReaderActions(
            session, document, parsed, writable && held == null, edit = { edit(parsed, null) },
        ) + document.rowActions(session, writable, mayTell) { acting.request = it }
    }

    NessieScreen(
        topBar = {
            PageTopBar(
                document.title.ifEmpty { session.proj("navigation.tileLabels.docs") },
                leading = NessieBarLeading.Back { session.emit("back") },
                overflow = if (menu.isEmpty()) emptyList() else listOf(menu),
                primary = if (editing == null) {
                    null
                } else {
                    NessieBarAction(NessieIconName.Check, session.docs("action.done")) {
                        scope.launch { if (editing.save(seal = true)) done() }
                    }
                },
            )
        },
        onRefresh = if (editing != null) {
            null
        } else {
            { reload() }
        },
    ) {
        failure?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
        DocsWikilinkCreate(session, document.spaceId, creating) { creating = null }
        DocsActions(session, acting) { gone ->
            if (gone) session.emit("back") else reload()
        }
        if (!lost) DocsPresenceSection(session, presence.peers)
        when {
            editing != null -> DocsEditorContent(editing, done)
            lost -> NessieErrorState(session.docs("error.documentLoad"), onRetry = { reload() })
            parsed == null -> NessieSpinner(label = session.docs("state.loading"))
            else -> {
                if (unreadable) {
                    NessiePageMargin { NessieNotice(session.docs("held.notRead"), tone = NessieTone.Warning) }
                }
                held?.let { draft ->
                    DocsDraftOffer(
                        session, draft, document, restorable = writable,
                        restore = { edit(parsed, draft) },
                        discard = {
                            try {
                                drafts.clear()
                                held = null
                            } catch (error: Exception) {
                                failure = session.docs("error.actionFailed")
                            }
                        },
                    )
                }
                DocsReviewNotices(session, document, writable, open, discussed = { discussed += 1 }) {
                    attempt { document = DocsApi.publish(session, document) }
                }
                DocsImportNotice(session, document)
                val lossy = !parsed.editable && writable && held == null && document.kind == "document"
                DocsReaderContent(
                    session, document, parsed, writable, discussed, open,
                    edit = if (lossy) ({ edit(parsed, null) }) else null,
                )
                DocsBacklinks(session, document.id, open)
                DocsLinkedTickets(session, document, open)
                DocsAttachments(session, document, writable)
                DocsBodySharing(session, document, writable, open)
                DocsExtras(session, document, writable, open, discussed = { discussed += 1 }) { reload() }
            }
        }
    }
}

private fun docsReaderActions(
    session: PageSession, page: DocsPage, content: DocsContent, editable: Boolean, edit: () -> Unit,
): List<NessieMenuItem> = buildList {
    if (editable && page.kind == "document" && content.editable) {
        add(NessieMenuItem(session.docs("action.edit"), NessieIconName.PencilLine, onClick = edit))
    }
}

/** A new name for a page. The name alone is sent, so nothing else about the page can change. */
@Composable
internal fun DocsRenameSheet(
    session: PageSession, draft: DocsRenameDraft, close: () -> Unit, confirm: () -> Unit,
) {
    NessieSheet(
        title = session.docs("action.rename"), isPresented = true, onClose = close,
        confirm = NessieSheetAction(
            session.docs("action.save"), enabled = draft.name.isNotBlank() && !draft.saving,
            isLoading = draft.saving, onClick = confirm,
        ),
    ) {
        NessiePageMargin {
            NessieFormField(session.docs("field.title"), isRequired = true, error = draft.failure) {
                NessieTextField(
                    draft.name, draft::change, session.docs("field.titlePlaceholder"),
                    hasError = draft.failure != null, enabled = !draft.saving, maxLength = 240,
                )
            }
        }
    }
}
