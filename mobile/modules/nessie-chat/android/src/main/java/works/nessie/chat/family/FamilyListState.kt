package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.NessieLoadPhase

/**
 * One list's items through the board's own read and the ticket writers the work board uses: Add is
 * a new ticket on this board, a tick moves it into the board's done column and an untick back to
 * its first column. A tap shows at once; a refusal puts it back and says so.
 */
internal class FamilyListState(
    var session: PageSession,
    private val scope: CoroutineScope,
    val boardId: String,
) {
    data class Loaded(
        val projectId: String,
        val list: FamilyList,
        val viewer: FamilyViewer,
        val people: List<FamilyPerson>,
    )

    var phase by mutableStateOf<NessieLoadPhase<Loaded>>(NessieLoadPhase.Loading)
        private set
    private var items by mutableStateOf(emptyList<FamilyListItem>())

    /** Taps the server has not confirmed yet: item id to the state the tap asked for. */
    private var pending by mutableStateOf(emptyMap<String, Boolean>())
    var refusal by mutableStateOf<String?>(null)
    /** Titles typed while an add is still on its way, the oldest first. */
    private val typed = ArrayList<String>()
    /** While any of them is still on its way. */
    var adding by mutableStateOf(false)
        private set
    private val moves = mutableListOf<Job>()
    private var loaded: Loaded? = null

    val open: List<FamilyListItem> get() = FamilyLists.split(items, pending).first
    val ticked: List<FamilyListItem> get() = FamilyLists.split(items, pending).second

    private fun boardPath(projectId: String) =
        "/api/v1/tasks/projects/${segment(projectId)}/boards/${segment(boardId)}"

    suspend fun load() {
        if (loaded == null) phase = NessieLoadPhase.Loading
        try {
            val projectId = session.familyProjectId() ?: return fail(session.fam("lists.noFamilyProject"))
            val boards = session.projRows("/api/v1/tasks/projects/${segment(projectId)}/boards")
            val list = FamilyLists.ordered(boards).firstOrNull { it.id == boardId }
                ?: return fail(session.fam("lists.missing"), always = true)
            val (next, read) = coroutineScope {
                val tasks = async { session.projObj(boardPath(projectId) + "/tasks").rows("tasks") }
                val viewer = async { session.familyViewer() }
                val assignees = async { familyOptional { session.projRows("/api/v1/tasks/assignees") }.orEmpty() }
                val reader = viewer.await()
                Loaded(projectId, list, reader, familyRoster(assignees.await(), reader.userId)) to
                    FamilyLists.items(tasks.await(), list.board)
            }
            loaded = next
            items = read
            pending = FamilyLists.settled(pending, read)
            phase = NessieLoadPhase.Loaded(next)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            fail(session.fam("lists.itemsError"))
        }
    }

    /** A failed refresh keeps what is on screen; only a first read, or a list that is gone, says so. */
    private fun fail(message: String, always: Boolean = false) {
        if (!always && loaded != null) return
        loaded = null
        phase = NessieLoadPhase.Failed(message)
    }

    private suspend fun reloadItems() {
        val current = loaded ?: return
        val tasks = familyOptional { session.projObj(boardPath(current.projectId) + "/tasks").rows("tasks") } ?: return
        items = FamilyLists.items(tasks, current.list.board)
        pending = FamilyLists.settled(pending, items)
    }

    fun toggle(item: FamilyListItem) {
        val current = loaded ?: return
        val columns = FamilyLists.columns(current.list.board) ?: return
        val next = !item.ticked
        val column = if (next) columns.second else columns.first
        refusal = null
        pending = pending + (item.id to next)
        moves.removeAll { it.isCompleted }
        moves += scope.launch {
            val moved = familyTry {
                session.post("/api/v1/tasks/${segment(item.id)}/move", JSONObject().put("columnId", column))
            }
            if (moved) {
                place(item.id, column)
            } else {
                // Forgotten only if it is still the newest tap on that item.
                if (pending[item.id] == next) pending = pending - item.id
                val title = item.title.ifEmpty { session.fam("lists.untitled") }
                refusal = session.fam(if (next) "lists.refused.tick" else "lists.refused.untick", "title" to title)
            }
        }
    }

    /** The server agreed: the item now sits in that column, ticked just now. */
    private fun place(itemId: String, column: String) {
        val current = loaded ?: return
        items = items.map { item ->
            if (item.id != itemId) item else {
                val task = JSONObject(item.task.toString()).put("columnId", column)
                    .put("updatedAt", FamilyDay.iso(Date()))
                FamilyListItem(task, FamilyLists.isTicked(task, current.list.board))
            }
        }
        pending = FamilyLists.settled(pending, items)
    }

    /**
     * Each add is sent after the one before it has landed, in the order typed, and each that was
     * refused is named in the one line under the field.
     */
    fun add(title: String) {
        val current = loaded ?: return
        refusal = null
        typed += title
        if (adding) return
        adding = true
        scope.launch {
            while (typed.isNotEmpty()) {
                // Off the list before it is sent, so a refusal never sends it twice.
                val next = typed.removeAt(0)
                val added = familyTry {
                    session.post("/api/v1/tasks", JSONObject().put("title", next)
                        .put("projectId", current.projectId).put("boardId", current.list.id))
                }
                if (added) reloadItems() else refusal = session.fam("lists.refused.add", "title" to next)
            }
        }.invokeOnCompletion { adding = false }
    }

    /** Sent once every tap still on its way has landed, so it clears what the person sees. */
    suspend fun clearTicked(): Boolean {
        val current = loaded ?: return false
        moves.toList().joinAll()
        val cleared = familyTry {
            session.post("/api/v1/tasks/archive-done", JSONObject().put("projectId", current.projectId)
                .put("boardId", current.list.id).put("olderThanDays", JSONObject.NULL))
        }
        if (cleared) reloadItems()
        return cleared
    }

    suspend fun rename(name: String): Boolean {
        val current = loaded ?: return false
        val board = familyOptional {
            session.exchange(boardPath(current.projectId), "PATCH", JSONObject().put("name", name)).obj("data")
        } ?: return false
        val renamed = JSONObject(current.list.board.toString()).put("name", board.text("name").ifEmpty { name })
        val next = current.copy(list = FamilyList(renamed, current.list.kind))
        loaded = next
        phase = NessieLoadPhase.Loaded(next)
        return true
    }

    suspend fun remove(): Boolean {
        val current = loaded ?: return false
        return familyTry {
            session.page(boardPath(current.projectId) + "/remove",
                JSONObject().put("action", "delete").put("confirmed", true))
        }
    }

    /** An item's sheet saved or removed it: read the list again. */
    suspend fun changed() = reloadItems()
}
