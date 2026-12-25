package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextRange
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

/** The notes in the document that is being read, for the lines that show them and take new ones. */
internal class DocsNotesContext(
    /** What is marked in each line, by where the line stands. */
    val marks: Map<List<Int>, List<NessieTextMark>>,
    val addLabel: String,
    val open: (String) -> Unit,
    /** Adds a note to words of a line. Null for a person who may only read. */
    val add: ((List<Int>, TextRange) -> Unit)?,
)

/** Set only around the body of a document that has notes. */
internal val LocalDocsNotes = compositionLocalOf<DocsNotesContext?> { null }

private fun noteAnchor(note: JSONObject): DocsAnchor? {
    val value = note.obj("anchor")
    val quote = value.text("quote")
    if (quote.isEmpty()) return null
    return DocsAnchor(quote, value.text("prefix"), value.text("suffix"), value.optInt("startOffset", 0))
}

/** The marks of the notes whose words are still in the text. The others are found under Comments. */
private fun DocsPassages.marks(session: PageSession, notes: List<JSONObject>): Map<List<Int>, List<NessieTextMark>> {
    val marks = mutableMapOf<List<Int>, MutableList<NessieTextMark>>()
    for (note in notes) {
        val place = noteAnchor(note)?.let { find(it) } ?: continue
        val isResolved = note.text("state") == "resolved"
        val label = session.docs("notes.view") + if (isResolved) " · " + session.docs("comments.resolved") else ""
        for ((path, range) in shown(place)) {
            marks.getOrPut(path) { mutableListOf() } +=
                NessieTextMark(note.id, TextRange(range.first, range.last + 1), label, isResolved)
        }
    }
    return marks
}

/**
 * The body of a document with the notes made on its passages, as the web's `PageNotesLayer` draws them: noted words
 * are marked and open their note, and whoever may write adds a note to the words they select. The notes are read
 * again with every new [page] and whenever [revision] counts up.
 */
@Composable
internal fun DocsNotesReader(
    session: PageSession, page: DocsPage, blocks: List<DocsBlock>, writable: Boolean, revision: Int,
    open: (DocsDestination) -> Unit,
) {
    var notes by remember(page.id) { mutableStateOf(emptyList<JSONObject>()) }
    var written by remember(page.id) { mutableIntStateOf(0) }
    var adding by remember(page.id) { mutableStateOf<DocsAnchor?>(null) }
    var opened by remember(page.id) { mutableStateOf<String?>(null) }
    LaunchedEffect(page, revision, written) {
        try {
            notes = withContext(PageReadMode(forceNetwork = true)) { DocsApi.notes(session, page.id) }
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            // The document reads as well without its marks, and Comments says why the notes are missing.
        }
    }
    val passages = remember(blocks) { DocsPassages(blocks) }
    val add: (List<Int>, TextRange) -> Unit = { path, range ->
        adding = passages.anchor(path, range.min, range.max)
    }
    val context = remember(passages, notes, writable) {
        DocsNotesContext(
            passages.marks(session, notes), session.docs("notes.add"), open = { opened = it },
            add = if (writable) add else null,
        )
    }
    CompositionLocalProvider(LocalDocsNotes provides context) { DocsBlocks(session, blocks, open = open) }
    adding?.let { anchor ->
        DocsNoteWriter(session, page, anchor, close = { adding = null }) {
            adding = null
            written += 1
        }
    }
    opened?.let { id ->
        NessieSheet(
            session.docs("comments.note"), isPresented = true, onClose = { opened = null },
            size = NessieSheetSize.Large,
        ) {
            DocsComments(session, page, writable, thread = id, close = { opened = null }) { written += 1 }
        }
    }
}

/** The sheet a new note is written in, under the words it is about. */
@Composable
private fun DocsNoteWriter(
    session: PageSession, page: DocsPage, anchor: DocsAnchor, close: () -> Unit, added: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var text by remember(anchor) { mutableStateOf("") }
    var busy by remember(anchor) { mutableStateOf(false) }
    var failed by remember(anchor) { mutableStateOf(false) }
    val title = session.docs("notes.add")
    fun add() {
        if (busy || text.isBlank()) return
        busy = true
        scope.launch {
            try {
                DocsApi.addNote(session, page.id, anchor, page.shown?.id, text.trim())
                added()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                // What was typed stays, so it can be sent again.
                failed = true
            } finally {
                busy = false
            }
        }
    }
    NessieSheet(
        title, isPresented = true, onClose = close,
        confirm = NessieSheetAction(title, enabled = text.isNotBlank() && !busy, isLoading = busy, onClick = ::add),
    ) {
        NessiePageMargin {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                if (failed) NessieNotice(session.docs("error.actionFailed"), tone = NessieTone.Warning)
                NessieInset(Modifier.fillMaxWidth()) {
                    NessieText("“${anchor.quote}”", color = NessieColorRole.InkMuted)
                }
                NessieTextArea(text, { text = it }, session.docs("notes.write"))
            }
        }
    }
}
