package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** One place documents can be picked from: a space, or a folder somebody shared on its own. */
private data class DocsPickPlace(
    val id: String, val name: String, val spaceId: String,
    /** The shared folder's page, when only its subtree may be read. */
    val rootId: String? = null,
)

private fun pickName(row: JSONObject) =
    listOf("displayName", "name", "label", "title").map { row.text(it) }.firstOrNull { it.isNotEmpty() }.orEmpty()

/** Every row of a cursor-paged list: a person looking for a space must find the oldest one too. */
internal suspend fun everyRow(session: PageSession, path: String, parameters: String = ""): List<JSONObject> {
    var next = ""
    val seen = mutableSetOf<String>()
    val found = mutableListOf<JSONObject>()
    do {
        val cursor = if (next.isEmpty()) "" else "cursor=" + segment(next)
        val query = listOf(parameters, "limit=100", cursor).filter { it.isNotEmpty() }.joinToString("&")
        val response = session.page(if (query.isEmpty()) path else "$path?$query")
        found += response.rows("data")
        val meta = response.obj("meta")
        next = if (meta.optBoolean("hasMore")) meta.text("nextCursor") else ""
    } while (next.isNotEmpty() && seen.add(next))
    return found
}

/**
 * Browses to a document or a folder to link, as the web's picker: a place first, then what it holds. With [only]
 * set, just pages of that kind can be chosen.
 */
@Composable
internal fun DocsTicketBrowser(
    session: PageSession, idle: Boolean, only: String? = null, link: (JSONObject) -> Unit,
) {
    var places by remember { mutableStateOf<List<DocsPickPlace>?>(null) }
    var place by remember { mutableStateOf<DocsPickPlace?>(null) }
    var pages by remember(place) { mutableStateOf<List<DocsPage>?>(null) }
    var trail by remember(place) { mutableStateOf(emptyList<DocsPage>()) }
    var failure by remember { mutableStateOf<String?>(null) }
    var revision by remember { mutableIntStateOf(0) }

    LaunchedEffect(place, revision) {
        val open = place
        try {
            if (open != null) {
                val root = open.rootId?.let { "?sharedRootPageId=" + segment(it) }.orEmpty()
                val found = session.page("/api/v1/knowledge/spaces/${segment(open.spaceId)}/page-summaries$root")
                    .rows("data").mapNotNull { DocsPage.of(it) }
                pages = found
                if (trail.isEmpty()) found.firstOrNull { it.id == open.rootId }?.let { trail = listOf(it) }
            } else {
                val spaces = everyRow(session, "/api/v1/knowledge/spaces", "includePersonal=true")
                val shared = everyRow(session, "/api/v1/knowledge/shared-with-me", "")
                places = spaces.map { DocsPickPlace(it.id, pickName(it), it.id) } + shared.map {
                    DocsPickPlace("shared:" + it.id, pickName(it), it.obj("home").text("spaceId"), it.id)
                }
            }
            failure = null
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            failure = error.refusal(session.docs("error.documentLoad"))
        }
    }

    failure?.let { NessieErrorState(it, layout = NessieStateLayout.Inline, onRetry = { revision++ }) }
    val open = place
    if (open == null) {
        val shown = places
        if (shown == null) {
            if (failure == null) NessieSpinner()
            return
        }
        shown.forEach { found ->
            NessieListRow(
                found.name,
                leading = NessieRowLeading.Icon(
                    if (found.rootId == null) NessieIconName.Folder else NessieIconName.Share, NessieTone.Accent,
                ),
                accessory = NessieRowAccessory.Chevron, onClick = { place = found },
            )
        }
        return
    }
    val held = pages
    if (held == null) {
        if (failure == null) NessieSpinner()
        return
    }
    val folder = trail.lastOrNull()
    // A shared folder is its own top: leaving it goes back to the places.
    val floor = if (open.rootId == null) 0 else 1
    NessieListRow(
        folder?.title ?: open.name,
        leading = NessieRowLeading.Icon(NessieIconName.ChevronLeft, NessieTone.Neutral),
        onClick = { if (trail.size > floor) trail = trail.dropLast(1) else place = null },
    )
    if (folder != null && only == null) {
        NessiePageMargin {
            NessieButton(
                session.docs("ticket.link"), { link(folder.value) }, icon = NessieIconName.Link, fullWidth = true,
                enabled = idle,
            )
        }
    }
    DocsListing(open.spaceId, open.name, held, writable = false, manageable = false)
        .children(folder?.id).filter { only == null || it.isFolder || it.kind == only }.forEach { page ->
            NessieListRow(
                page.title.ifEmpty { session.proj("common.activity.untitled") },
                leading = NessieRowLeading.Icon(
                    page.icon, if (page.isFolder) NessieTone.Accent else NessieTone.Info,
                ),
                accessory = if (page.isFolder) NessieRowAccessory.Chevron else null,
                onClick = { if (page.isFolder) trail = trail + page else if (idle) link(page.value) },
            )
        }
}
