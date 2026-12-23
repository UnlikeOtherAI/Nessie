package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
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

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        onRefresh = { actions.refresh() },
        topBar = {
            NessieTopBar(session.fam("notes.title"), leading = familyLeading(session), actions = listOf(
                NessieBarAction(NessieIconName.Plus, session.fam("notes.newNote"), enabled = !making && data != null) {
                    if (data?.spaces?.family == null) make(FamilyNotes.Shelf.Mine) else choosing = true
                },
            ))
        },
    ) {
        when {
            data == null && read.failed -> NessieErrorState(session.fam("notes.error"), onRetry = actions::refresh)
            data == null -> NessieSkeleton()
            else -> {
                NessiePageMargin {
                    NessieSearchField(query, { query = it }, placeholder = session.fam("notes.search.placeholder"))
                }
                refusal?.let { FamilyRefusalLine(it) }
                val family = data.family.filter { FamilyNotes.matches(it, query) }
                val mine = data.mine.filter { FamilyNotes.matches(it, query) }
                val searching = query.isNotBlank()
                if (searching && family.isEmpty() && mine.isEmpty()) {
                    NessiePageMargin { NessieText(session.fam("notes.search.none"), color = NessieColorRole.InkMuted) }
                } else {
                    if (data.spaces.family != null && (!searching || family.isNotEmpty())) {
                        FamilyNotesShelf(session, FamilyNotes.Shelf.Family, family)
                    }
                    if (!searching || mine.isNotEmpty()) FamilyNotesShelf(session, FamilyNotes.Shelf.Mine, mine)
                }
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

@Composable
private fun FamilyNotesShelf(session: PageSession, shelf: FamilyNotes.Shelf, notes: List<JSONObject>) {
    val key = "notes.shelf.${shelf.key}"
    NessieSection(
        Modifier.testTag("family.notes.${shelf.key}"), title = session.fam("$key.title"), footer = session.fam("$key.who"),
    ) {
        if (notes.isEmpty()) {
            NessiePageMargin { NessieText(session.fam("$key.empty"), color = NessieColorRole.InkMuted) }
        }
        notes.forEach { note ->
            key(note.id) {
                NessieListRow(
                    note.text("title").ifEmpty { session.fam("notes.untitled") },
                    subtitle = note.text("summary").ifEmpty { null },
                    meta = FamilyNotes.changed(session, note.text("updatedAt")),
                    leading = NessieRowLeading.Icon(NessieIconName.Note),
                    accessory = NessieRowAccessory.Chevron,
                    titleLines = 1,
                    onClick = { session.open(FamilyPaths.note(note.id)) },
                )
            }
        }
    }
}
