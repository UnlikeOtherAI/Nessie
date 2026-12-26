package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.family.ui.*
import works.nessie.ui.*

private data class FamilyListsData(
    val projectId: String?,
    val lists: List<FamilyList>,
    /** Open items per list; a list whose items did not load shows no count. */
    val left: Map<String, Int>,
)

private suspend fun PageSession.familyLists(): FamilyListsData {
    val projectId = familyProjectId() ?: return FamilyListsData(null, emptyList(), emptyMap())
    val project = segment(projectId)
    val lists = FamilyLists.ordered(projRows("/api/v1/tasks/projects/$project/boards"))
    val left = coroutineScope {
        lists.map { list ->
            async {
                val tasks = familyOptional {
                    projObj("/api/v1/tasks/projects/$project/boards/${segment(list.id)}/tasks").rows("tasks")
                }
                list.id to tasks?.let { FamilyLists.items(it, list.board).count { item -> !item.ticked } }
            }
        }.awaitAll()
    }
    return FamilyListsData(projectId, lists, left.mapNotNull { (id, count) -> count?.let { id to it } }.toMap())
}

/**
 * `/family/lists` — the family's lists, Shopping and To do first, each with how much is left.
 * A list is a board of the family's own project (`GET /api/v1/tasks/projects/:id/boards`).
 */
@Composable
internal fun FamilyListsPage(session: PageSession) {
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    var showCreate by remember { mutableStateOf(false) }
    var newName by remember { mutableStateOf("") }
    var creating by remember { mutableStateOf(false) }
    var createError by remember { mutableStateOf<String?>(null) }
    val read = readPage(session.route.owner, actions.version) { session.familyLists() }
    // Read again when the person comes back to this screen: what it shows may have changed.
    RefreshVisiblePage(session, read.loading) { actions.refresh() }
    val data = read.value

    fun create() {
        val current = data ?: return
        val projectId = current.projectId ?: return
        val name = newName.trim()
        if (name.isEmpty()) {
            createError = session.fam("lists.name.required")
            return
        }
        val body = JSONObject().put("name", name)
        // A new list ticks like To do: the same two columns.
        current.lists.firstOrNull { it.kind == FamilyListKind.ToDo }?.let { body.put("copyColumnsFromBoardId", it.id) }
        creating = true
        scope.launch {
            val board = familyOptional { session.post("/api/v1/tasks/projects/${segment(projectId)}/boards", body) }
            creating = false
            if (board == null) {
                createError = session.fam("lists.name.createFailed")
                return@launch
            }
            showCreate = false
            actions.refresh()
            if (board.id.isNotEmpty()) session.open(FamilyPaths.list(board.id))
        }
    }

    FamilyScreen(
        session, session.fam("lists.title"), onRefresh = { actions.refresh() },
        action = if (data?.projectId == null) null else FamilyHeaderAction(
            session.fam("lists.newList"), tag = "family.lists.new",
        ) {
            createError = null
            newName = ""
            showCreate = true
        },
    ) {
        FamilyStack {
            FamilyLoad(session, read, session.fam("lists.error"), rows = 4, retry = actions::refresh) { loaded ->
                if (loaded.projectId == null) {
                    FamEmpty(session.fam("lists.noFamilyProject"), icon = NessieIconName.Checklist)
                } else FamRows(loaded.lists) { list ->
                    val left = loaded.left[list.id]
                    FamRow(
                        list.name,
                        line = when (left) {
                            null -> null
                            0 -> session.fam("lists.count.none")
                            else -> session.famCount("lists.count.left", left)
                        },
                        onClick = { session.open(FamilyPaths.list(list.id)) },
                        mark = {
                            FamRowIcon(when (list.kind) {
                                FamilyListKind.Shopping -> NessieIconName.ShoppingBasket
                                FamilyListKind.ToDo -> NessieIconName.Check
                                FamilyListKind.Other -> NessieIconName.List
                            })
                        },
                        trailing = { FamChevron() },
                    )
                }
            }
        }
    }
    NessieSheet(
        session.fam("lists.name.newTitle"),
        isPresented = showCreate,
        onClose = { if (!creating) showCreate = false },
        confirm = NessieSheetAction(
            session.fam("lists.name.create"), enabled = newName.isNotBlank() && !creating, isLoading = creating,
        ) { create() },
    ) {
        NessiePageMargin {
            NessieFormField(session.fam("lists.name.label"), isRequired = true, error = createError) {
                NessieTextField(newName, { newName = it }, session.fam("lists.name.placeholder"), onSubmit = { create() })
            }
        }
    }
}
