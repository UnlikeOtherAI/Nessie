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

internal enum class ProjectTab { Overview, Board, Backlog, Insights, Docs, Dashboards, Settings }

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
                    ProjectTab.Settings -> projPath(projectId, "settings")
                }
                session.open(target)
            }
        },
        tabs = listOf(
            NessieTab(ProjectTab.Overview, session.proj("shell.projectSections.overview")),
            NessieTab(ProjectTab.Board, session.proj("navigation.tileLabels.board")),
            NessieTab(ProjectTab.Backlog, session.proj("navigation.tileLabels.backlog")),
            NessieTab(ProjectTab.Insights, session.proj("navigation.tileLabels.insights")),
            NessieTab(ProjectTab.Docs, session.proj("navigation.tileLabels.docs")),
            NessieTab(ProjectTab.Dashboards, session.proj("navigation.tileLabels.dashboards")),
            NessieTab(ProjectTab.Settings, session.proj("navigation.tileLabels.settings")),
        ),
    )
}

@Composable
internal fun ProjectsPage(session: PageSession) {
    val parts = session.uri.pathSegments
    if (parts.firstOrNull() != "projects") return
    key(session.route.owner, session.route.address) {
        when {
            parts.size == 1 -> ProjectsMenuPage(session)
            parts.size == 2 && parts[1] == "directory" -> ProjectsDirectoryPage(session)
            parts.size == 3 && parts[1] == "shared-boards" -> ProjectSharedBoardPage(session, parts[2])
            parts.size == 3 && parts[1] == "security" -> ProjectSecurityPage(session, parts[2])
            parts.size == 5 && parts[1] == "security" && parts[3] == "findings" ->
                ProjectSecurityFindingPage(session, parts[2], parts[4])
            parts.size == 2 -> ProjectOverviewPage(session, parts[1])
            parts.size == 3 && parts[2] == "board" -> ProjectBoardPage(session, parts[1])
            parts.size == 3 && parts[2] == "backlog" -> ProjectBacklogPage(session, parts[1])
            parts.size == 3 && parts[2] == "insights" -> ProjectInsightsPage(session, parts[1])
            parts.size == 3 && parts[2] == "dashboards" -> ProjectDashboardsPage(session, parts[1])
            parts.size == 4 && parts[2] == "dashboards" -> ProjectDashboardDetailPage(session, parts[1], parts[3])
            parts.size == 3 && parts[2] == "settings" -> ProjectSettingsPage(session, parts[1])
            parts.size == 5 && parts[2] == "boards" && parts[4] == "settings" ->
                ProjectBoardSettingsPage(session, parts[1], parts[3])
            parts.size >= 4 && parts[2] == "docs" && parts[3] == "tables" -> {
                val tableId = if (parts.size >= 5 && parts[4] != "deleted") parts[4] else null
                val deleted = parts.size >= 5 && parts[4] == "deleted"
                ProjectTablesPage(session, parts[1], tableId, deleted)
            }
            parts.size >= 3 && parts[2] == "docs" -> {
                val docId = if (parts.size >= 4 && parts[3] !in setOf("folder", "tables")) parts[3] else null
                val folderId = if (parts.size >= 5 && parts[3] == "folder") parts[4] else null
                ProjectDocsPage(session, parts[1], docId, folderId)
            }
            else -> LaunchedEffect(session.route.owner) { session.emit("present-web") }
        }
    }
}
