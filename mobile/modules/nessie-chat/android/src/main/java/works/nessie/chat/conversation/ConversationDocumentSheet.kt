package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject
import works.nessie.ui.*

/** The line in the conversation that stands for a document being written, or for what became of it. */
@Composable
internal fun ConversationDocumentRow(session: PageSession, document: JSONObject, open: () -> Unit) {
    val copy = session.copy
    val title = document.text("title").ifEmpty { copy("Untitled") }
    val line = when (document.text("state")) {
        "saved" -> "$title · ${copy("Saved")}"
        "stopped" -> "$title · ${copy("Stopped")}"
        "failed" -> "$title · ${copy("Not saved")}"
        else ->
            if (document.text("title").isEmpty()) copy("Writing document…") else copy("Writing “%@”…", title)
    }
    NessieListRow(line, onClick = open)
}

/**
 * The document as it is written: the text so far, where the file will land, and the two decisions the
 * reader owns, hide or stop. It reads the server's copy again whenever the thread stream says it changed.
 */
@Composable
internal fun ConversationDocumentSheet(
    session: PageSession,
    route: ConversationRoute,
    state: ConversationTranscriptState,
    document: String,
    close: () -> Unit,
) {
    val copy = session.copy
    val scope = rememberCoroutineScope()
    val path = "${route.threadApi}/document-streams/${segment(document)}"
    var detail by remember(document) { mutableStateOf<JSONObject?>(null) }
    var failure by remember(document) { mutableStateOf<String?>(null) }
    var choosing by remember(document) { mutableStateOf(false) }
    var confirmStop by remember(document) { mutableStateOf(false) }
    var busy by remember(document) { mutableStateOf(false) }
    val info = detail?.optJSONObject("session") ?: JSONObject()
    val status = info.text("status")
    val writing = status.isEmpty() || status == "streaming" || status == "saving"
    val title = info.text("title").ifEmpty { copy("Untitled") }

    suspend fun read() {
        try {
            detail = session.get(path)
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            // The document is not one this person may read, or no longer exists.
            if (error.accessLost) {
                state.removeDocument(document)
                close()
            }
        }
    }
    LaunchedEffect(document) {
        var seen = -1
        var idle = 0
        while (true) {
            val now = state.documentRevision(document)
            idle++
            val live = detail?.optJSONObject("session")?.text("status").orEmpty()
            // A missed stream event is made up for by a slower read while the document is still open.
            if (now != seen || (idle >= 8 && (live == "streaming" || live == "saving"))) {
                seen = now
                idle = 0
                read()
            }
            delay(700)
        }
    }

    fun send(refusal: String, request: suspend () -> Unit) {
        failure = null
        scope.launch {
            try {
                request()
                read()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                failure = copy(refusal)
            } finally {
                busy = false
            }
        }
    }

    // The document follows the writing (`useCursorFollow.ts`): while it is written its newest words stay in view
    // until the reader scrolls away; a new edit, or asking to follow again, brings the view back to them.
    val scroll = rememberScrollState()
    var following by remember(document) { mutableStateOf(true) }
    // True while the list moves because this sheet moved it, which must not read as the reader scrolling.
    val ownScroll = remember { AtomicBoolean(false) }
    val markdown = detail?.text("markdown").orEmpty()
    fun follow() {
        scope.launch {
            ownScroll.set(true)
            try { scroll.scrollTo(scroll.maxValue) } finally { ownScroll.set(false) }
        }
    }
    LaunchedEffect(scroll) {
        snapshotFlow { scroll.isScrollInProgress }.filter { it }.collect { if (!ownScroll.get()) following = false }
    }
    LaunchedEffect(state.editCount(document)) { following = true }
    LaunchedEffect(following, writing) { if (following && writing) follow() }
    val refusal = documentRefusal(info.text("errorReason"))

    NessieSheet(
        if (choosing) copy("Change where this document is saved") else title,
        true, close, size = NessieSheetSize.Large,
        // The sheet's own scroll cannot be followed, so the document scrolls where it is drawn.
        scrolls = false,
    ) {
        if (choosing) {
            SheetColumn(Modifier.weight(1f, fill = false).verticalScroll(rememberScrollState())) {
                ConversationDocumentTarget(session) { space, folder ->
                    choosing = false
                    busy = true
                    send("Could not change where this document is saved.") {
                        session.post(
                            "$path/target",
                            JSONObject().put("spaceId", space).put("parentPageId", folder.ifEmpty { JSONObject.NULL }),
                        )
                    }
                }
                NessieButton(copy("Cancel"), { choosing = false }, fullWidth = true)
            }
            return@NessieSheet
        }
        Box(Modifier.weight(1f, fill = false)) {
            SheetColumn(
                Modifier.verticalScroll(scroll),
                Modifier.onSizeChanged { if (following && writing) follow() },
            ) {
                if (markdown.isEmpty()) {
                    NessieNotice(copy("Waiting for the first words…"), tone = NessieTone.Info)
                } else {
                    TranscriptText(session, markdown)
                }
            }
            if (writing && !following) {
                NessieButton(
                    copy("Follow edit"), { following = true },
                    modifier = Modifier.align(Alignment.BottomEnd).padding(NessieSpace.s12),
                    variant = NessieButtonVariant.Secondary,
                )
            }
        }
        SheetColumn {
            if (refusal != null) NessieNotice(
                "${copy(refusal)} ${copy("The text above stays here until you close it.")}", tone = NessieTone.Warning,
            )
            failure?.let { NessieNotice(it, tone = NessieTone.Warning) }
            if (detail != null) {
                val target = info.optJSONObject("target") ?: JSONObject()
                val space = target.text("spaceName").ifEmpty {
                    copy(if (target.text("spaceId").isEmpty()) "Choose a location" else "Space")
                }
                val name = if (title.endsWith(".md", ignoreCase = true)) title else "$title.md"
                NessieListRow(
                    listOf(space, target.text("parentTitle"), name).filter { it.isNotEmpty() }.joinToString(" › "),
                    subtitle = copy(if (busy) "Moving…" else "Change"),
                    onClick = if (refusal != null || busy) null else ({ choosing = true }),
                )
            }
            if (writing && detail != null) {
                NessieButton(
                    copy(if (confirmStop) "Stop — nothing is saved" else "Stop"),
                    {
                        if (!confirmStop) {
                            confirmStop = true
                        } else {
                            val run = info.text("runId")
                            send("Could not stop this document run.") {
                                session.post("/api/v1/agents/runs/${segment(run)}/cancel", JSONObject())
                            }
                        }
                    },
                    destructive = confirmStop, fullWidth = true,
                )
            } else if (info.text("pageId").isNotEmpty()) {
                NessieButton(
                    copy("Open document"),
                    {
                        val space = info.optJSONObject("target")?.text("spaceId").orEmpty()
                        close()
                        session.open(
                            "/knowledge-base?spaceId=${segment(space)}&pageId=${segment(info.text("pageId"))}",
                        )
                    },
                    variant = NessieButtonVariant.Primary, fullWidth = true,
                )
            }
            NessieButton(copy(if (writing) "Hide" else "Close"), close, fullWidth = true)
        }
    }
}

/**
 * What the sheet puts in a column it does not scroll itself: centred and as wide as a page reads, its parts a
 * space apart, as the sheet's own column lays them out. [outer] takes the scroll, [inner] the part that grows.
 */
@Composable
private fun SheetColumn(
    outer: Modifier = Modifier, inner: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        outer.fillMaxWidth().padding(vertical = NessieSpace.s16),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            inner.widthIn(max = NessieSize.readableWidth).fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s16),
            content = content,
        )
    }
}

private fun documentRefusal(reason: String) = when (reason) {
    "budget_stopped" -> "The run stopped at its budget before the document was saved."
    "cancelled" -> "You stopped this document. Nothing was saved."
    "executor_lost" -> "The machine writing this document stopped, so nothing was saved. Ask again."
    "invalid_args" -> "The location for this document was not valid, so nothing was saved."
    "run_failed" -> "The run failed before the document was saved."
    "save_failed" -> "The document could not be saved to the knowledge base."
    "superseded" -> "The agent restarted this document, so this attempt was dropped."
    "truncated" -> "The document was cut short, so nothing was saved."
    else -> null
}

/** A space this person can write to, then a folder in it. [chosen] gets an empty folder for the top level. */
@Composable
private fun ConversationDocumentTarget(session: PageSession, chosen: (String, String) -> Unit) {
    val copy = session.copy
    val scope = rememberCoroutineScope()
    var spaces by remember { mutableStateOf<List<DocsDestinationSpace>?>(null) }
    var space by remember { mutableStateOf<DocsDestinationSpace?>(null) }
    var folders by remember { mutableStateOf<List<DocsPage>>(emptyList()) }
    var trail by remember { mutableStateOf<List<DocsPage>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var failed by remember { mutableStateOf(false) }

    fun load(run: suspend () -> Unit) {
        scope.launch {
            loading = true
            failed = false
            try {
                run()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                failed = true
            } finally {
                loading = false
            }
        }
    }
    LaunchedEffect(Unit) { load { spaces = DocsApi.destinations(session) } }

    if (failed) NessieNotice(copy("Could not change where this document is saved."), tone = NessieTone.Warning)
    val inside = space
    when {
        loading -> NessieSpinner(label = copy("Loading…"))
        inside != null -> {
            val parent = trail.lastOrNull()?.id.orEmpty()
            val children = folders.filter { it.parentId == parent }.sortedBy { it.title.lowercase() }
            NessieListRow(copy("Back"), onClick = {
                if (trail.isEmpty()) space = null else trail = trail.dropLast(1)
            })
            children.forEach { folder -> NessieListRow(folder.title, onClick = { trail = trail + folder }) }
            if (children.isEmpty()) {
                NessieNotice(copy("No folders here — the document saves at this level."), tone = NessieTone.Info)
            }
            NessieButton(
                copy("Save in %@", trail.lastOrNull()?.title ?: inside.name),
                { chosen(inside.id, parent) },
                variant = NessieButtonVariant.Primary, fullWidth = true,
            )
        }
        spaces?.isEmpty() == true ->
            NessieNotice(copy("No spaces you can write to."), tone = NessieTone.Info)
        else -> spaces.orEmpty().forEach { found ->
            NessieListRow(found.name, onClick = {
                load {
                    folders = DocsApi.pages(session, found.id).filter { it.isFolder }
                    trail = emptyList()
                    space = found
                }
            })
        }
    }
}
