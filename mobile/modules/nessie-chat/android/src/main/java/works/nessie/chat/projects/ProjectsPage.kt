package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageSession.proj(key: String, vararg args: Pair<String, Any?>): String =
    copy.text("Projects", key, *args)

internal fun PageSession.projCount(key: String, count: Int): String {
    val lang = copy.locale.language
    val form = when {
        count == 1 -> "one"
        lang == "cs" && count in 2..4 -> "few"
        else -> "other"
    }
    val specific = proj("${key}_$form", "count" to count)
    if (specific != "${key}_$form") return specific
    return proj("${key}_other", "count" to count)
}

/** "3 min ago", the glance on a comment or a file (web `relativeTime`); a month back it is the date. */
internal fun PageSession.projAgo(iso: String): String {
    val at = parseTime(iso)?.time ?: return ""
    val minutes = Math.round((System.currentTimeMillis() - at) / 60_000.0).toInt()
    if (minutes < 1) return proj("comments.relative.justNow")
    if (minutes < 60) return projCount("comments.relative.minutes", minutes)
    val hours = Math.round(minutes / 60.0).toInt()
    if (hours < 48) return projCount("comments.relative.hours", hours)
    val days = Math.round(hours / 24.0).toInt()
    return if (days < 30) projCount("comments.relative.days", days) else copy.date(iso)
}

internal fun projDetails(vararg parts: String): String =
    parts.filter(String::isNotBlank).joinToString(" · ")

internal fun projStatusTone(status: String): NessieTone = when (status) {
    "done", "completed", "verified", "active" -> NessieTone.Success
    "in_progress", "working", "review" -> NessieTone.Info
    "blocked", "critical", "high", "urgent", "refused" -> NessieTone.Danger
    "waiting", "medium", "planned" -> NessieTone.Warning
    else -> NessieTone.Neutral
}

internal fun PageSession.projStatusLabel(status: String): String {
    val key = "task.status.$status"
    val value = proj(key)
    return if (value == key) status.replace('_', ' ').replaceFirstChar { it.uppercase() } else value
}

internal fun PageSession.projPriorityLabel(priority: String): String {
    val key = "task.priority.$priority"
    val value = proj(key)
    return if (value == key) priority.replaceFirstChar { it.uppercase() } else value
}

internal fun PageSession.projBoardName(board: JSONObject): String {
    val key = board.text("systemNameKey")
    if (key.isNotEmpty()) {
        val direct = proj("boardNames.$key")
        if (direct != "boardNames.$key") return direct
        val prefixed = proj("boardNames.board.$key")
        if (prefixed != "boardNames.board.$key") return prefixed
    }
    return board.text("name")
}

internal fun PageSession.projColumnName(column: JSONObject): String {
    val key = column.text("systemNameKey")
    if (key.isNotEmpty()) {
        val direct = proj("boardNames.$key")
        if (direct != "boardNames.$key") return direct
        val prefixed = proj("boardNames.column.$key")
        if (prefixed != "boardNames.column.$key") return prefixed
    }
    return column.text("name")
}

internal fun PageSession.projShareAccessLabel(access: String): String {
    val key = "boardSharing.${access.ifEmpty { "read" }}"
    val value = proj(key)
    return if (value == key) access.replaceFirstChar { it.uppercase() } else value
}

internal fun projPath(projectId: String, tab: String = ""): String {
    val base = "/projects/${segment(projectId)}"
    return if (tab.isEmpty()) base else "$base/$tab"
}

internal fun projBoardSettingsPath(projectId: String, boardId: String): String =
    "/projects/${segment(projectId)}/boards/${segment(boardId)}/settings"

internal suspend fun PageSession.projRows(path: String): List<JSONObject> {
    val response = page(path)
    val direct = response.opt("data")
    return when (direct) {
        is JSONArray -> direct.rows()
        is JSONObject -> direct.rows("items")
            .ifEmpty { direct.rows("rows") }
            .ifEmpty { direct.rows("tasks") }
            .ifEmpty { direct.rows("tables") }
            .ifEmpty { direct.rows("deletedTables") }
            .ifEmpty { direct.rows("comments") }
        else -> emptyList()
    }
}

internal suspend fun PageSession.projObj(path: String): JSONObject = page(path).obj("data")

// Backlog and Insights have no tab, as on the web: their pages only open from a direct link.
internal enum class ProjectTab { Overview, Board, Backlog, Insights, Docs, Dashboards, Architecture, Settings }

@Composable
internal fun ProjectSectionTabs(session: PageSession, projectId: String, active: ProjectTab) {
    NessieTabStrip(
        value = active,
        onChange = { next ->
            if (next != active) {
                val target = when (next) {
                    ProjectTab.Overview -> projPath(projectId)
                    ProjectTab.Board -> projPath(projectId, "board")
                    ProjectTab.Backlog -> projPath(projectId, "backlog")
                    ProjectTab.Insights -> projPath(projectId, "insights")
                    ProjectTab.Docs -> projPath(projectId, "docs")
                    ProjectTab.Dashboards -> projPath(projectId, "dashboards")
                    ProjectTab.Architecture -> projPath(projectId, "architecture")
                    ProjectTab.Settings -> projPath(projectId, "settings")
                }
                session.open(target)
            }
        },
        tabs = listOf(
            NessieTab(ProjectTab.Overview, session.proj("shell.projectSections.overview")),
            NessieTab(ProjectTab.Board, session.proj("navigation.tileLabels.board")),
            NessieTab(ProjectTab.Docs, session.proj("navigation.tileLabels.docs")),
            NessieTab(ProjectTab.Dashboards, session.proj("navigation.tileLabels.dashboards")),
            NessieTab(ProjectTab.Architecture, session.proj("navigation.tileLabels.architecture")),
            NessieTab(ProjectTab.Settings, session.proj("navigation.tileLabels.settings")),
        ),
    )
}

@Composable
internal fun ProjectsPage(session: PageSession) {
    val parts = session.uri.pathSegments
    if (parts.firstOrNull() != "projects") return
    // A board's filters, a review's lists and the ticket open over a board or an overview are its query:
    // changing one keeps the screen and what it has read.
    val keeps = parts.size == 3 && (parts[1] == "security" || parts[2] in setOf("board", "architecture")) ||
        parts.size == 2 && parts[1] != "directory"
    key(session.route.owner, if (keeps) session.uri.path else session.route.address) {
        when {
            parts.size == 1 -> ProjectsMenuPage(session)
            parts.size == 2 && parts[1] == "directory" -> ProjectsDirectoryPage(session)
            parts.size == 3 && parts[1] == "shared-boards" -> ProjectSharedBoardPage(session, parts[2])
            parts.size == 3 && parts[1] == "security" -> ReviewWorkspace(session, parts[2], security = true)
            parts.size == 5 && parts[1] == "security" && parts[3] == "findings" ->
                ReviewFindingPage(session, parts[2], parts[4], security = true)
            parts.size == 2 -> ProjectOverviewPage(session, parts[1])
            parts.size == 3 && parts[2] == "board" -> ProjectBoardPage(session, parts[1])
            parts.size == 3 && parts[2] == "backlog" -> ProjectBacklogPage(session, parts[1])
            parts.size == 3 && parts[2] == "insights" -> ProjectInsightsPage(session, parts[1])
            parts.size == 3 && parts[2] == "dashboards" -> ProjectDashboardsPage(session, parts[1])
            parts.size == 4 && parts[2] == "dashboards" -> ProjectDashboardDetailPage(session, parts[1], parts[3])
            (parts.size == 5 || parts.size == 7) && parts[2] == "dashboards" && parts[4] == "designer" ->
                ProjectDashboardDetailPage(session, parts[1], parts[3], parts.drop(4))
            parts.size == 3 && parts[2] == "architecture" -> ReviewWorkspace(session, parts[1], security = false)
            parts.size == 5 && parts[2] == "architecture" && parts[3] == "findings" ->
                ReviewFindingPage(session, parts[1], parts[4], security = false)
            parts.size == 3 && parts[2] == "settings" -> {
                val source = session.uri.getQueryParameter("source").orEmpty()
                if (session.uri.getQueryParameter("section") == "sources" && source.isNotEmpty()) {
                    ProjectSourceLinkPage(session, parts[1], source)
                } else {
                    ProjectSettingsPage(session, parts[1])
                }
            }
            parts.size == 5 && parts[2] == "boards" && parts[4] == "settings" ->
                ProjectBoardSettingsPage(session, parts[1], parts[3])
            parts.size >= 4 && parts[2] == "docs" && parts[3] == "tables" -> {
                val tableId = if (parts.size >= 5 && parts[4] != "deleted") parts[4] else null
                val deleted = parts.size >= 5 && parts[4] == "deleted"
                val rowId = if (parts.size >= 7 && parts[5] == "rows") parts[6] else null
                ProjectTablesPage(session, parts[1], tableId, deleted, rowId)
            }
            parts.size >= 3 && parts[2] == "docs" -> DocsPlaceScreen(session, DocsPlace.of(session.route.address))
            // The core draws its own "can't open this here" screen over an address nothing knows.
            else -> LaunchedEffect(session.route.owner) { session.emit("missing") }
        }
    }
}
