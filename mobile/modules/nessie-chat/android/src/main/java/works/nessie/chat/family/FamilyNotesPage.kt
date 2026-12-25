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
import java.text.SimpleDateFormat
import java.util.Date
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.family.ui.*
import works.nessie.ui.*

/**
 * The two shelves of notes, from reads the work interface already makes: Family notes are the
 * documents space of the family's own project, which everyone in the family reads and writes; My
 * notes are the person's own space, which only they can read
 * (`admin/src/family/notes/useFamilyNotes.ts`).
 */
internal object FamilyNotes {
    enum class Shelf(val key: String) { Family("family"), Mine("mine") }

    /** `family` is null when the family has no chat yet, and so no project of its own. */
    data class Spaces(val family: String?, val mine: String) {
        fun id(shelf: Shelf): String? = if (shelf == Shelf.Family) family else mine

        fun shelf(space: String): Shelf? = when {
            space.isEmpty() -> null
            space == family -> Shelf.Family
            space == mine -> Shelf.Mine
            else -> null
        }
    }

    suspend fun spaces(session: PageSession): Spaces = coroutineScope {
        val project = async { session.familyProjectId() }
        val mine = session.post("/api/v1/knowledge/my-docs", JSONObject()).text("spaceId")
        val family = project.await()?.let {
            session.post("/api/v1/knowledge/projects/${segment(it)}/documents", JSONObject()).id
        }
        Spaces(family, mine)
    }

    /**
     * A note is a live document of its space; folders, files and spreadsheets are not notes.
     * Newest change first.
     */
    suspend fun notes(session: PageSession, space: String): List<JSONObject> =
        session.projRows("/api/v1/knowledge/spaces/${segment(space)}/page-summaries").filter {
            it.text("kind") == "document" && it.text("status") != "archived" && it.text("deletedAt").isEmpty()
        }.sortedWith(compareByDescending<JSONObject> { it.text("updatedAt") }.thenBy { it.id })

    private val whitespace = Regex("""\s+""")

    /** Every word typed must appear in the title or the line, in any order and any case. */
    fun matches(note: JSONObject, query: String): Boolean {
        val text = (note.text("title") + " " + note.text("summary")).lowercase()
        return query.lowercase().split(whitespace).filter { it.isNotEmpty() }.all { it in text }
    }

    /** "Changed today at 09:30", "Changed on Thursday", "Changed on 3 Dec". */
    fun changed(session: PageSession, instant: String, now: Date = Date()): String? {
        val moment = FamilyDay.instant(instant) ?: return null
        val locale = session.copy.locale
        val days = FamilyDay.daysBetween(FamilyDay.startOfDay(moment), FamilyDay.startOfDay(now))
        return when {
            days <= 0 -> session.fam("notes.changed.today", "time" to FamilyDay.time(moment, locale))
            days < 7 -> session.fam("notes.changed.day", "day" to SimpleDateFormat("EEEE", locale).format(moment))
            else -> session.fam("notes.changed.date", "date" to FamilyDay.dayAndMonth(moment, locale))
        }
    }
}

private data class FamilyNotesData(
    val spaces: FamilyNotes.Spaces, val family: List<JSONObject>, val mine: List<JSONObject>,
)

private suspend fun PageSession.familyNotes(): FamilyNotesData = coroutineScope {
    val spaces = FamilyNotes.spaces(this@familyNotes)
    val mine = async { FamilyNotes.notes(this@familyNotes, spaces.mine) }
    val family = spaces.family?.let { FamilyNotes.notes(this@familyNotes, it) }.orEmpty()
    FamilyNotesData(spaces, family, mine.await())
}

/**
 * `/family/notes` — both shelves on one screen, a search over what their rows show, and New note,
 * which asks where the note should go.
 */
@Composable
internal fun FamilyNotesPage(session: PageSession) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    val read = readPage(session.route.owner, actions.version) { session.familyNotes() }
    // Read again when the person comes back to this screen: what it shows may have changed.
    RefreshVisiblePage(session, read.loading) { actions.refresh() }
    val data = read.value
    var query by remember { mutableStateOf("") }
    var choosing by remember { mutableStateOf(false) }
    var making by remember { mutableStateOf(false) }
    var refusal by remember { mutableStateOf<String?>(null) }

    fun make(shelf: FamilyNotes.Shelf) {
        val space = data?.spaces?.id(shelf) ?: return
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
            if (data?.spaces?.family == null) make(FamilyNotes.Shelf.Mine) else choosing = true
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
            make(FamilyNotes.Shelf.Family)
        },
        NessieMenuItem(session.fam("notes.shelf.mine.title"), NessieIconName.Lock) {
            choosing = false
            make(FamilyNotes.Shelf.Mine)
        },
    ))
}

/** The search and what it finds on each shelf. */
@Composable
private fun FamilyNotesShelves(
    session: PageSession, data: FamilyNotesData, query: String, search: (String) -> Unit, refusal: String?,
) = Column(verticalArrangement = Arrangement.spacedBy(FamSpace.section)) {
    FamField(
        query, search, session.fam("notes.search.placeholder"), label = session.fam("notes.search.label"),
        icon = NessieIconName.Search, action = ImeAction.Search,
    )
    refusal?.let { FamilyRefusal(it) }
    val family = data.family.filter { FamilyNotes.matches(it, query) }
    val mine = data.mine.filter { FamilyNotes.matches(it, query) }
    val searching = query.isNotBlank()
    if (searching && family.isEmpty() && mine.isEmpty()) {
        FamQuiet(session.fam("notes.search.none"))
    } else {
        if (data.spaces.family != null && (!searching || family.isNotEmpty())) {
            FamilyNotesShelf(session, FamilyNotes.Shelf.Family, family)
        }
        if (!searching || mine.isNotEmpty()) FamilyNotesShelf(session, FamilyNotes.Shelf.Mine, mine)
    }
}

@Composable
private fun FamilyNotesShelf(session: PageSession, shelf: FamilyNotes.Shelf, notes: List<JSONObject>) {
    val key = "notes.shelf.${shelf.key}"
    val muted = LocalFamPalette.current.inkMuted
    FamSection(session.fam("$key.title"), Modifier.testTag("family.notes.${shelf.key}")) {
        FamText(session.fam("$key.who"), FamType.Note, colour = muted)
        if (notes.isEmpty()) FamQuiet(session.fam("$key.empty"), Modifier.padding(top = FamSpace.small))
        FamRows(notes) { note ->
            val changed = FamilyNotes.changed(session, note.text("updatedAt"))
            FamRow(
                note.text("title").ifEmpty { session.fam("notes.untitled") }, line = note.text("summary"),
                onClick = { session.open(FamilyPaths.note(note.id)) },
                mark = { FamRowIcon(NessieIconName.Note) },
                trailing = if (changed == null) null else ({
                    FamText(changed, FamType.Small, Modifier.widthIn(max = 110.dp), muted, align = TextAlign.End)
                }),
            )
        }
    }
}
