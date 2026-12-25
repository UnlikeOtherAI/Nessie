package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.family.ui.*
import works.nessie.ui.*

private data class FamilyShelves(
    val spaces: FamilyNotesSpaces, val family: List<DocsPage>, val mine: List<DocsPage>,
)

private suspend fun PageSession.familyShelves(): FamilyShelves = coroutineScope {
    val spaces = familyNotesSpaces()
    val mine = async { familyNotes(spaces.mine) }
    FamilyShelves(spaces, spaces.family?.let { familyNotes(it) }.orEmpty(), mine.await())
}

/**
 * `/family/notes` — both shelves on one screen, a search over what their rows show, and New note,
 * which asks where the note should go.
 */
@Composable
internal fun FamilyNotesPage(session: PageSession) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    val read = readPage(session.route.owner, actions.version) { session.familyShelves() }
    // Read again when the person comes back to this screen: what it shows may have changed.
    RefreshVisiblePage(session, read.loading) { actions.refresh() }
    val data = read.value
    var query by remember { mutableStateOf("") }
    var choosing by remember { mutableStateOf(false) }
    var making by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }

    fun make(shelf: FamilyNotesShelf) {
        val space = data?.spaces?.space(shelf) ?: return
        if (making) return
        making = true
        refusal = null
        scope.launch {
            val made = familyOptional {
                session.post(
                    "/api/v1/knowledge/spaces/${segment(space)}/pages",
                    JSONObject().put("kind", "document").put("title", session.fam("notes.untitled")))
            }
            making = false
            if (made != null && made.id.isNotEmpty()) session.open(FamilyPaths.note(made.id))
            else refusal = session.fam("notes.new.failed")
        }
    }

    FamilyScreen(
        session, session.fam("notes.title"), onRefresh = { actions.refresh() },
        action = FamilyHeaderAction(
            session.fam("notes.newNote"), tag = "family.notes.new", enabled = !making && data != null,
        ) {
            if (data?.spaces?.family == null) make(FamilyNotesShelf.Mine) else choosing = true
        },
    ) {
        FamilyStack(spacing = FamSpace.section) {
            FamilyLoad(session, read, session.fam("notes.error"), rows = 6, retry = actions::refresh) { loaded ->
                FamilyNotesShelves(session, loaded, query, { query = it }, refusal)
            }
        }
    }
    NessieActions(session.fam("notes.new.title"), choosing, { choosing = false }, listOf(
        NessieMenuItem(session.fam("notes.shelf.family.title"), NessieIconName.Users) {
            choosing = false
            make(FamilyNotesShelf.Family)
        },
        NessieMenuItem(session.fam("notes.shelf.mine.title"), NessieIconName.Lock) {
            choosing = false
            make(FamilyNotesShelf.Mine)
        },
    ))
}

/** The search and what it finds on each shelf. */
@Composable
private fun FamilyNotesShelves(
    session: PageSession, data: FamilyShelves, query: String, search: (String) -> Unit, refusal: String?,
) = Column(verticalArrangement = Arrangement.spacedBy(FamSpace.section)) {
    FamField(
        query, search, session.fam("notes.search.placeholder"), label = session.fam("notes.search.label"),
        icon = NessieIconName.Search, action = ImeAction.Search,
    )
    refusal?.let { FamilyRefusal(it) }
    val family = data.family.filter { session.familyNoteMatches(it, query) }
    val mine = data.mine.filter { session.familyNoteMatches(it, query) }
    val searching = query.isNotBlank()
    if (searching && family.isEmpty() && mine.isEmpty()) {
        FamQuiet(session.fam("notes.search.none"))
    } else {
        if (data.spaces.family != null && (!searching || family.isNotEmpty())) {
            FamilyNotesShelf(session, FamilyNotesShelf.Family, family)
        }
        if (!searching || mine.isNotEmpty()) FamilyNotesShelf(session, FamilyNotesShelf.Mine, mine)
    }
}

@Composable
private fun FamilyNotesShelf(session: PageSession, shelf: FamilyNotesShelf, notes: List<DocsPage>) {
    val muted = LocalFamPalette.current.inkMuted
    FamSection(session.famShelf(shelf, "title"), Modifier.testTag("family.notes.${shelf.key}")) {
        FamText(session.famShelf(shelf, "who"), FamType.Note, colour = muted)
        if (notes.isEmpty()) FamQuiet(session.famShelf(shelf, "empty"), Modifier.padding(top = FamSpace.small))
        FamRows(notes) { note ->
            FamRow(
                note.title.ifEmpty { session.fam("notes.untitled") }, line = note.summary,
                onClick = { session.open(FamilyPaths.note(note.id)) },
                mark = { FamRowIcon(NessieIconName.Note) },
                trailing = {
                    FamText(
                        session.familyNoteChanged(note), FamType.Small, Modifier.widthIn(max = 110.dp), muted,
                        align = TextAlign.End)
                },
            )
        }
    }
}
