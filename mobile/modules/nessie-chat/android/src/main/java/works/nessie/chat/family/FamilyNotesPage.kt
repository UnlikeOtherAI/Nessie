package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** `/family/notes` and one note at `/family/notes/:pageId`. */
@Composable
internal fun FamilyNotesPage(session: PageSession) {
    val noteId = session.uri.pathSegments.getOrNull(2).orEmpty()
    if (noteId.isEmpty()) FamilyNotesShelves(session)
    else key(noteId) { FamilyNotesView(session, noteId) }
}

private data class FamilyShelves(
    val spaces: FamilyNotesSpaces, val family: List<DocsPage>, val mine: List<DocsPage>,
) {
    fun notes(shelf: FamilyNotesShelf) = if (shelf == FamilyNotesShelf.Family) family else mine
}

/** Family notes, then My notes, each newest first, with one search field over both. */
@Composable
internal fun FamilyNotesShelves(session: PageSession) {
    // On a tablet the shelves stand in their own column; the screen beside it asks for a note.
    val column = LocalPagePalette.current["sidebarPercent"] != null
    val picksOne = LocalPagePalette.current["besideList"] == "true"
    val current = LocalPagePalette.current["current"]
    val actions = rememberActions()
    var query by remember { mutableStateOf("") }
    var choosing by remember { mutableStateOf(false) }
    val read = readPage(session.route.owner, actions.version) {
        val spaces = session.familyNotesSpaces()
        val family = spaces.family?.let { session.familyNotes(it) }.orEmpty()
        FamilyShelves(spaces, family, session.familyNotes(spaces.mine))
    }
    // A note renamed or moved beside the list changes its row, so the shelves are read again.
    LaunchedEffect(current) { if (current != null && read.value != null) actions.refresh() }
    InboxLive(session, "family-notes", DOCS_LIVE_INTERVAL, actions.busy != null) { actions.refresh() }
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        width = familyScreenWidth(),
        onRefresh = { actions.refresh() },
        topBar = {
            NessieTopBar(
                session.famHouse("notes.title"),
                leading = if (column || picksOne) null else NessieBarLeading.Back { session.emit("back") },
                primary = NessieBarAction(NessieIconName.Plus, session.famHouse("notes.newNote")) {
                    actions.clearError()
                    choosing = true
                },
            )
        },
    ) {
        if (picksOne) {
            NessieEmptyState(
                session.famHouse("notes.title"), message = session.famHouse("notes.pick"),
                icon = NessieIconName.Document,
            )
            return@NessieScreen
        }
        val value = read.value
        if (value == null) {
            if (read.failed) {
                NessieErrorState(session.famHouse("notes.error"), onRetry = { actions.refresh() })
            } else NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            return@NessieScreen
        }
        NessiePageMargin {
            NessieTextField(
                query, { query = it }, session.famHouse("notes.search.placeholder"), icon = NessieIconName.Search,
            )
        }
        val shelves = FamilyNotesShelf.entries.toList()
        val section: @Composable (FamilyNotesShelf) -> Unit = { shelf ->
            FamilyNotesSection(session, shelf, value.notes(shelf), query, current)
        }
        // A list column is narrow however wide the tablet is.
        if (column) shelves.forEach { section(it) } else FamilyCardGrid(shelves, section)
    }

    NessieSheet(
        title = session.famHouse("notes.new.title"), isPresented = choosing, onClose = { choosing = false },
    ) {
        NessieSection {
            FamilyNotesShelf.entries.forEach { shelf ->
                NessieListRow(
                    session.famShelf(shelf, "title"), subtitle = session.famShelf(shelf, "who"),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = {
                        actions.submit("family-note-new", session.famHouse("notes.new.failed")) {
                            val space = checkNotNull(read.value?.spaces?.space(shelf))
                            val body = JSONObject().put("title", session.famHouse("notes.untitled"))
                                .put("kind", "document")
                            val path = "/api/v1/knowledge/spaces/${segment(space)}/pages"
                            val page = DocsPage.of(session.post(path, body))
                                ?: throw PageFailure(DocsApi.pageMissing)
                            choosing = false
                            session.open(FamilyPaths.note(page.id))
                        }
                    },
                )
            }
        }
        actions.error?.let { FamilyRefusalLine(it) }
    }
}

@Composable
private fun FamilyNotesSection(
    session: PageSession, shelf: FamilyNotesShelf, all: List<DocsPage>, query: String, current: String?,
) {
    val notes = all.filter { session.familyNoteMatches(it, query) }
    val open = current?.substringBefore('?')
    NessieSection(title = session.famShelf(shelf, "title"), footer = session.famShelf(shelf, "who")) {
        if (notes.isEmpty()) {
            NessieListRow(
                if (query.isBlank()) session.famShelf(shelf, "empty") else session.famHouse("notes.search.none"),
            )
        }
        notes.forEach { note ->
            key(note.id) {
                NessieListRow(
                    note.title, subtitle = note.summary.ifEmpty { null },
                    meta = session.familyNoteChanged(note), accessory = NessieRowAccessory.Chevron,
                    isSelected = open == FamilyPaths.note(note.id),
                    onClick = { session.open(FamilyPaths.note(note.id)) },
                )
            }
        }
    }
}
