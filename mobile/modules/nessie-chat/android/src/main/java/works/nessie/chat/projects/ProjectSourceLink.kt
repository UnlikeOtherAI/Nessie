package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/**
 * `/projects/:projectId/settings?section=sources&source=…` — the link of a board-source alert. It names
 * the source and not its board, so this reads the board and goes on to its Sources tab, as the web does.
 */
@Composable
internal fun ProjectSourceLinkPage(session: PageSession, projectId: String, sourceId: String) {
    val actions = rememberActions()
    val read = readPage("source-link:$projectId:$sourceId", actions.version) {
        session.projObj("/api/v1/tasks/projects/${segment(projectId)}/sources/${segment(sourceId)}")
    }
    LaunchedEffect(read.value, read.loading, read.failed) {
        val source = read.value ?: return@LaunchedEffect
        if (read.loading || read.failed) return@LaunchedEffect
        val board = source.text("boardId")
        session.open(
            if (board.isEmpty()) "${projPath(projectId, "settings")}?section=boards"
            else "${projBoardSettingsPath(projectId, board)}?tab=sources&source=${segment(sourceId)}",
        )
    }
    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("boardSettings.title"), leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
    ) {
        if (read.failed && !read.loading) {
            NessieErrorState(session.proj("boardSettings.sourcesError"), onRetry = actions::refresh)
        } else {
            NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        }
    }
}
