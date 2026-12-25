package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** One board as its settings screen holds it: the reads every tab shares and the one way a change is sent. */
internal class BoardSettings(
    val session: PageSession,
    val actions: PageActions,
    val projectId: String,
    val boardId: String,
    private val report: (String) -> Unit,
) {
    val projectPath = "/api/v1/tasks/projects/${segment(projectId)}"
    val boardPath = "$projectPath/boards/${segment(boardId)}"
    val busy get() = actions.busy != null

    /**
     * Sends one change, says how it went and reads the board again. [refusal] words a machine code the
     * server answered with; [failure] is what is said otherwise.
     */
    fun change(failure: String, refusal: (PageFailure) -> String? = { null }, work: suspend () -> Unit) {
        actions.submitRecovering("board", { error ->
            val words = (error as? PageFailure)?.let(refusal) ?: session.proj(failure)
            report(words)
            words
        }) {
            work()
            report(session.proj("boardSettings.saved"))
            actions.refresh()
        }
    }
}

internal data class BoardSettingsBoard(
    val board: JSONObject,
    /** The project's boards that are not archived. */
    val boards: List<JSONObject>,
    val canModify: Boolean,
    /** A guest sees no sharing tab, by the server's standing for the session. */
    val guest: Boolean,
) {
    val archived get() = board.text("archivedAt").isNotEmpty()
    val managed get() = board.text("managedSourceId").isNotEmpty()
}

@Composable
internal fun ProjectBoardSettingsPage(session: PageSession, projectId: String, boardId: String) {
    val actions = rememberActions()
    var tab by remember(boardId) {
        mutableStateOf(session.uri.getQueryParameter("tab").orEmpty().ifEmpty { "general" })
    }
    var toast by remember { mutableStateOf<NessieToast?>(null) }
    val settings = remember(projectId, boardId) {
        BoardSettings(session, actions, projectId, boardId) { toast = NessieToast(it) }
    }

    val read = readPage(projectId to boardId, actions.version) {
        val entry = session.projObj(settings.projectPath)
        val project = entry.optJSONObject("project") ?: entry
        val boards = session.projRows("${settings.projectPath}/boards")
        val board = boards.firstOrNull { it.id == boardId }
            ?: session.projRows("${settings.projectPath}/boards?archived=true").firstOrNull { it.id == boardId }
        val canModify = project.optBoolean("viewerCanWrite") || entry.text("access") == "full"
        val guest = session.projObj("/api/auth/me").obj("context").text("standing") == "guest"
        BoardSettingsBoard(board ?: JSONObject(), boards, canModify, guest)
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("boardSettings.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        val loaded = read.value
        when {
            loaded == null && read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            loaded == null -> NessieErrorState(session.proj("boardSettings.loadError"), onRetry = actions::refresh)
            loaded.board.id.isEmpty() -> NessieEmptyState(session.proj("boardSettings.missing"))
            loaded.archived -> BoardArchivedSection(settings, loaded)
            else -> {
                NessieTabStrip(
                    value = tab,
                    onChange = { tab = it },
                    tabs = listOfNotNull(
                        NessieTab("general", session.proj("boardSettings.general")),
                        NessieTab("columns", session.proj("boardSettings.columns")),
                        NessieTab("watchers", session.proj("boardSettings.watchers")),
                        NessieTab("labels", session.proj("boardSettings.labels")),
                        NessieTab("types", session.proj("taskTypes.title")),
                        NessieTab("sources", session.proj("projectSettings.sectionLabels.sources")),
                        NessieTab("sharing", session.proj("boardSharing.title")).takeUnless { loaded.guest },
                    ),
                )
                when (if (loaded.guest && tab == "sharing") "general" else tab) {
                    "columns" -> BoardColumnsTab(settings, loaded)
                    "labels" -> BoardLabelsTab(settings, loaded)
                    "types" -> BoardTypesTab(settings, loaded)
                    "watchers" -> BoardWatchersTab(settings, loaded)
                    "sources" -> BoardSourcesTab(settings, loaded)
                    "sharing" -> BoardSharingTab(settings)
                    else -> BoardGeneralTab(settings, loaded)
                }
            }
        }
    }
}
