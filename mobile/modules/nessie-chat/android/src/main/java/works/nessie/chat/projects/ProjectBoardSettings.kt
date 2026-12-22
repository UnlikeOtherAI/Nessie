package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

private data class BoardSettingsData(
    val board: JSONObject,
    val labels: List<JSONObject>,
    val types: List<JSONObject>,
    val watchers: List<JSONObject>,
)

@Composable
internal fun ProjectBoardSettingsPage(session: PageSession, projectId: String, boardId: String) {
    val actions = rememberActions()
    val pSeg = segment(projectId)
    val bSeg = segment(boardId)
    val initialTab = session.uri.getQueryParameter("tab").orEmpty().ifEmpty { "general" }
    var tab by remember(boardId) { mutableStateOf(initialTab) }
    var boardName by remember(boardId) { mutableStateOf("") }
    var newColumnName by remember { mutableStateOf("") }
    var newLabelName by remember { mutableStateOf("") }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(projectId to boardId, actions.version) {
        val boards = session.projRows("/api/v1/tasks/projects/$pSeg/boards")
        val board = boards.firstOrNull { it.id == boardId } ?: JSONObject()
        val labels = runCatching { session.projRows("/api/v1/tasks/projects/$pSeg/boards/$bSeg/labels") }
            .getOrDefault(emptyList())
        val types = runCatching { session.projRows("/api/v1/tasks/projects/$pSeg/boards/$bSeg/types") }
            .getOrDefault(emptyList())
        val watchers = runCatching { session.projRows("/api/v1/tasks/projects/$pSeg/boards/$bSeg/watchers") }
            .getOrDefault(emptyList())
        boardName = board.text("name")
        BoardSettingsData(board, labels, types, watchers)
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(
                session.proj("boardSettings.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        NessieTabStrip(
            value = tab,
            onChange = { tab = it },
            tabs = listOf(
                NessieTab("general", session.proj("boardSettings.general")),
                NessieTab("columns", session.proj("boardSettings.columns")),
                NessieTab("labels", session.proj("boardSettings.labels")),
                NessieTab("types", session.proj("taskTypes.title")),
                NessieTab("watchers", session.proj("boardSettings.watchers")),
            ),
        )
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("boardSettings.loadError"),
                onRetry = actions::refresh,
            )
            else -> {
                val data = read.value ?: return@NessieScreen
                when (tab) {
                    "columns" -> {
                        NessieSection(title = session.proj("boardSettings.columns")) {
                            data.board.rows("columns").forEach { col ->
                                NessieListRow(
                                    session.projColumnName(col),
                                    subtitle = col.text("stage").ifEmpty { null },
                                    leading = NessieRowLeading.Icon(NessieIconName.Columns, NessieTone.Accent),
                                )
                            }
                        }
                        NessiePageMargin {
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                NessieTextField(
                                    newColumnName,
                                    { newColumnName = it },
                                    session.proj("boardSettings.newColumnNamePlaceholder"),
                                    modifier = Modifier.weight(1f),
                                )
                                NessieButton(
                                    session.proj("common.add"),
                                    onClick = {
                                        val trimmed = newColumnName.trim()
                                        if (trimmed.isEmpty()) return@NessieButton
                                        actions.submit("add-col", session.proj("boardSettings.addColumnError")) {
                                            session.exchange(
                                                "/api/v1/tasks/projects/$pSeg/boards/$bSeg/columns",
                                                "POST",
                                                JSONObject().put("name", trimmed),
                                            )
                                            newColumnName = ""
                                            toast = NessieToast(session.proj("boardSettings.saved"))
                                            actions.refresh()
                                        }
                                    },
                                    size = NessieButtonSize.Compact,
                                )
                            }
                        }
                    }
                    "labels" -> {
                        NessieSection(title = session.proj("boardSettings.labels")) {
                            if (data.labels.isEmpty()) {
                                NessieEmptyState(session.proj("labelSettings.empty"), icon = NessieIconName.Bookmark)
                            } else {
                                data.labels.forEach { label ->
                                    NessieListRow(
                                        label.text("name"),
                                        leading = NessieRowLeading.Icon(NessieIconName.Bookmark, NessieTone.Accent),
                                    )
                                }
                            }
                        }
                        NessiePageMargin {
                            Row(
                                Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                NessieTextField(
                                    newLabelName,
                                    { newLabelName = it },
                                    session.proj("labelSettings.labelNamePlaceholder"),
                                    modifier = Modifier.weight(1f),
                                )
                                NessieButton(
                                    session.proj("common.add"),
                                    onClick = {
                                        val trimmed = newLabelName.trim()
                                        if (trimmed.isEmpty()) return@NessieButton
                                        actions.submit("add-label", session.proj("labelSettings.addError")) {
                                            session.exchange(
                                                "/api/v1/tasks/projects/$pSeg/boards/$bSeg/labels",
                                                "POST",
                                                JSONObject().put("name", trimmed),
                                            )
                                            newLabelName = ""
                                            toast = NessieToast(session.proj("boardSettings.saved"))
                                            actions.refresh()
                                        }
                                    },
                                    size = NessieButtonSize.Compact,
                                )
                            }
                        }
                    }
                    "types" -> NessieSection(title = session.proj("taskTypes.title")) {
                        data.types.forEach { type ->
                            NessieListRow(
                                type.text("name"),
                                leading = NessieRowLeading.Icon(NessieIconName.Shapes, NessieTone.Info),
                            )
                        }
                    }
                    "watchers" -> NessieSection(title = session.proj("boardSettings.watchers")) {
                        if (data.watchers.isEmpty()) {
                            NessieEmptyState(session.proj("boardSettings.noWatchers"), icon = NessieIconName.Eye)
                        } else {
                            data.watchers.forEach { watcher ->
                                val title = watcher.text("displayName").ifEmpty { watcher.text("email") }
                                NessieListRow(title, leading = NessieRowLeading.Avatar(title))
                            }
                        }
                    }
                    else -> {
                        NessiePageMargin {
                            NessieFormField(session.proj("boardSettings.boardName"), isRequired = true) {
                                NessieTextField(boardName, { boardName = it }, session.proj("boardSettings.boardName"))
                            }
                        }
                        NessiePageMargin {
                            NessieButton(
                                session.proj("common.save"),
                                onClick = {
                                    val trimmed = boardName.trim()
                                    if (trimmed.isEmpty()) return@NessieButton
                                    actions.submit("save-board", session.proj("boardSettings.saveError")) {
                                        session.exchange(
                                            "/api/v1/tasks/projects/$pSeg/boards/$bSeg",
                                            "PATCH",
                                            JSONObject().put("name", trimmed),
                                        )
                                        toast = NessieToast(session.proj("boardSettings.saved"))
                                        actions.refresh()
                                    }
                                },
                                variant = NessieButtonVariant.Primary,
                                fullWidth = true,
                                isLoading = actions.busy == "save-board",
                            )
                        }
                    }
                }
            }
        }
    }
}
