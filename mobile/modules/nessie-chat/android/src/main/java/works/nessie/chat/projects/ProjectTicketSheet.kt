package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ProjectTicketSheet(
    session: PageSession,
    projectId: String,
    boardId: String,
    columns: List<JSONObject>,
    taskId: String?,
    canWrite: Boolean,
    onClose: () -> Unit,
    /** A ticket this one depends on, or that waits for it, was opened: its id and its project's. */
    onOpenTicket: (String, String) -> Unit = { _, _ -> },
    /** Dependencies save on their own, while the sheet stays open. */
    onDependenciesChanged: () -> Unit = {},
    onSaved: () -> Unit,
) {
    val actions = rememberActions()
    var title by remember(taskId) { mutableStateOf("") }
    var detail by remember(taskId) { mutableStateOf("") }
    var columnId by remember(taskId) { mutableStateOf(columns.firstOrNull()?.id.orEmpty()) }
    // Where the ticket already is: saving moves it only when the reader chose another column.
    var savedColumnId by remember(taskId) { mutableStateOf("") }
    var priority by remember(taskId) { mutableStateOf("medium") }
    var storyPoints by remember(taskId) { mutableStateOf("") }
    var taskKey by remember(taskId) { mutableStateOf("") }
    var checklist by remember(taskId) { mutableStateOf<List<JSONObject>>(emptyList()) }
    var comments by remember(taskId) { mutableStateOf<List<JSONObject>>(emptyList()) }
    var activity by remember(taskId) { mutableStateOf<List<JSONObject>>(emptyList()) }
    var newStep by remember { mutableStateOf("") }
    var newComment by remember { mutableStateOf("") }
    var loading by remember(taskId) { mutableStateOf(taskId != null) }
    var loadFailed by remember(taskId) { mutableStateOf(false) }

    LaunchedEffect(taskId, actions.version) {
        if (taskId == null) {
            loading = false
            loadFailed = false
            return@LaunchedEffect
        }
        loading = true
        loadFailed = false
        try {
            val seg = segment(taskId)
            val task = session.projObj("/api/v1/tasks/$seg")
            title = task.text("title")
            detail = task.text("detail")
            columnId = task.obj("boardPlacement").text("columnId").ifEmpty { task.text("columnId") }
            savedColumnId = columnId
            priority = task.text("priority").ifEmpty { "medium" }
            storyPoints = task.optInt("storyPoints").takeIf { it > 0 }?.toString().orEmpty()
            taskKey = task.text("key")
            val checkResp = runCatching { session.projObj("/api/v1/tasks/$seg/checklist") }.getOrNull()
            checklist = checkResp?.rows("steps")?.ifEmpty { checkResp.rows("items") }.orEmpty()
            comments = runCatching { session.projRows("/api/v1/tasks/$seg/comments") }.getOrDefault(task.rows("comments"))
            activity = runCatching { session.projRows("/api/v1/tasks/$seg/activity") }.getOrDefault(emptyList())
        } catch (cancelled: kotlinx.coroutines.CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            loadFailed = true
            if (error.accessLost) {
                title = ""; detail = ""; checklist = emptyList(); comments = emptyList(); activity = emptyList()
            }
        }
        loading = false
    }

    val sheetTitle = if (taskId == null) {
        session.proj("boardView.newTask")
    } else {
        taskKey.ifEmpty { session.proj("taskDialog.title") }
    }

    NessieSheet(
        title = sheetTitle,
        isPresented = true,
        onClose = onClose,
        size = NessieSheetSize.Large,
        confirm = if (canWrite && !loadFailed) {
            NessieSheetAction(
                title = session.proj("common.save"),
                enabled = !loading && title.trim().isNotEmpty() && actions.busy == null,
                isLoading = actions.busy == "save-ticket",
            ) {
                val trimmed = title.trim()
                val pts = storyPoints.trim().toIntOrNull()
                actions.submit("save-ticket", session.proj("common.forms.actionFailed")) {
                    if (taskId == null) {
                        val body = JSONObject()
                            .put("projectId", projectId)
                            .put("boardId", boardId)
                            .put("title", trimmed)
                            .put("detail", detail.trim())
                            .put("priority", priority)
                        if (columnId.isNotEmpty()) body.put("columnId", columnId)
                        if (pts != null) body.put("storyPoints", pts)
                        session.exchange("/api/v1/tasks", "POST", body)
                    } else {
                        val seg = segment(taskId)
                        val body = JSONObject()
                            .put("title", trimmed)
                            .put("detail", detail.trim())
                            .put("priority", priority)
                        if (pts != null) body.put("storyPoints", pts)
                        session.exchange("/api/v1/tasks/$seg", "PATCH", body)
                        if (columnId.isNotEmpty() && columnId != savedColumnId) {
                            session.exchange("/api/v1/tasks/$seg/move", "POST", JSONObject().put("columnId", columnId))
                        }
                    }
                    onSaved()
                }
            }
        } else {
            null
        },
    ) {
        if (loading) {
            NessieSkeleton(variant = NessieSkeletonVariant.Detail)
        } else {
            actions.error?.let {
                NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) }
            }
            NessiePageMargin {
                NessieFormField(session.proj("taskDialog.title"), isRequired = true) {
                    NessieTextField(
                        title,
                        { title = it },
                        session.proj("taskDialog.titlePlaceholder"),
                        enabled = canWrite,
                    )
                }
            }
            NessiePageMargin {
                NessieFormField(session.proj("taskDescription.title")) {
                    NessieTextArea(
                        detail,
                        { detail = it },
                        session.proj("taskDescription.placeholder"),
                        enabled = canWrite,
                    )
                }
            }
            if (columns.isNotEmpty()) {
                NessiePageMargin {
                    NessieFormField(session.proj("taskFields.column")) {
                        NessieSelect(
                            session.proj("taskFields.column"),
                            columnId,
                            { columnId = it },
                            columns.map { NessieOption(it.id, session.projColumnName(it)) },
                            enabled = canWrite,
                        )
                    }
                }
            }
            NessiePageMargin {
                NessieFormField(session.proj("taskDialog.priority.label")) {
                    NessieSegmentedControl(
                        session.proj("taskDialog.priority.label"),
                        priority,
                        { if (canWrite) priority = it },
                        listOf("low", "medium", "high", "urgent").map {
                            NessieOption(it, session.projPriorityLabel(it))
                        },
                    )
                }
            }
            NessiePageMargin {
                NessieFormField(session.proj("backlog.storyPoints")) {
                    NessieTextField(
                        storyPoints,
                        { storyPoints = it.filter(Char::isDigit) },
                        "0",
                        enabled = canWrite,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    )
                }
            }
            if (taskId != null) {
                ProjectTicketDependencies(
                    session = session,
                    taskId = taskId,
                    projectId = projectId,
                    boardId = boardId,
                    canWrite = canWrite,
                    onOpen = onOpenTicket,
                    onChanged = onDependenciesChanged,
                )
                TicketChecklistSection(
                    session = session,
                    taskId = taskId,
                    items = checklist,
                    newStep = newStep,
                    canWrite = canWrite,
                    onNewStepChange = { newStep = it },
                    actions = actions,
                    onUpdated = { updated -> checklist = updated },
                )
                TicketCommentsSection(
                    session = session,
                    taskId = taskId,
                    comments = comments,
                    newComment = newComment,
                    canWrite = canWrite,
                    onNewCommentChange = { newComment = it },
                    actions = actions,
                    onPosted = {
                        newComment = ""
                        actions.refresh()
                    },
                )
                if (activity.isNotEmpty()) {
                    NessieSection(title = session.proj("common.activity.title")) {
                        activity.take(15).forEach { entry ->
                            val summary = entry.text("summary").ifEmpty { entry.text("action") }
                            val actor = entry.obj("actor").text("displayName").ifEmpty { entry.text("actorName") }
                            val whenText = session.copy.date(entry.text("createdAt"))
                            NessieListRow(
                                summary,
                                subtitle = projDetails(actor, whenText).ifEmpty { null },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TicketChecklistSection(
    session: PageSession,
    taskId: String,
    items: List<JSONObject>,
    newStep: String,
    canWrite: Boolean,
    onNewStepChange: (String) -> Unit,
    actions: PageActions,
    onUpdated: (List<JSONObject>) -> Unit,
) {
    NessieSection(title = session.proj("checklist.title")) {
        if (items.isEmpty()) {
            NessieEmptyState(session.proj("checklist.empty"), icon = NessieIconName.Checklist)
        } else {
            items.forEachIndexed { idx, item ->
                val done = item.optBoolean("completed") || item.text("completedAt").isNotEmpty()
                val stepKey = item.text("key").ifEmpty { item.id }
                NessieChoiceRow(
                    title = item.text("title"),
                    isSelected = done,
                    onClick = {
                        if (!canWrite) return@NessieChoiceRow
                        val next = items.mapIndexed { i, it ->
                            JSONObject(it.toString()).apply { if (i == idx) put("completed", !done) }
                        }
                        onUpdated(next)
                        actions.submit("toggle-check-$idx", session.proj("checklist.saveError")) {
                            session.exchange(
                                "/api/v1/tasks/${segment(taskId)}/checklist",
                                "PATCH",
                                JSONObject().put("action", "update").put("stepKey", stepKey).put("completed", !done),
                            )
                        }
                    },
                    kind = NessieChoiceKind.Multiple,
                )
            }
        }
    }
    if (canWrite) {
        NessiePageMargin {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                NessieTextField(
                    newStep,
                    onNewStepChange,
                    session.proj("checklist.newStep"),
                    modifier = Modifier.weight(1f),
                )
                NessieButton(
                    session.proj("common.add"),
                    onClick = {
                        val trimmed = newStep.trim()
                        if (trimmed.isEmpty()) return@NessieButton
                        val added = JSONObject().put("title", trimmed).put("completed", false)
                        val next = items + added
                        onNewStepChange("")
                        onUpdated(next)
                        actions.submit("add-check", session.proj("checklist.saveError")) {
                            session.exchange(
                                "/api/v1/tasks/${segment(taskId)}/checklist",
                                "PATCH",
                                JSONObject().put("action", "add").put("title", trimmed),
                            )
                        }
                    },
                    size = NessieButtonSize.Compact,
                )
            }
        }
    }
}

@Composable
private fun TicketCommentsSection(
    session: PageSession,
    taskId: String,
    comments: List<JSONObject>,
    newComment: String,
    canWrite: Boolean,
    onNewCommentChange: (String) -> Unit,
    actions: PageActions,
    onPosted: () -> Unit,
) {
    NessieSection(title = session.proj("comments.title")) {
        if (comments.isEmpty()) {
            NessieEmptyState(session.proj("comments.empty"), icon = NessieIconName.Message)
        } else {
            comments.forEach { comment ->
                val author = comment.obj("author").text("displayName")
                    .ifEmpty { comment.text("authorName") }
                    .ifEmpty { session.proj("comments.person") }
                NessieListRow(
                    comment.text("body"),
                    subtitle = projDetails(author, session.copy.date(comment.text("createdAt"))).ifEmpty { null },
                    titleLines = 6,
                )
            }
        }
    }
    if (canWrite) {
        NessiePageMargin {
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                NessieTextField(
                    newComment,
                    onNewCommentChange,
                    session.proj("comments.writePlaceholder"),
                    modifier = Modifier.weight(1f),
                )
                NessieButton(
                    session.proj("common.siteAgent.send"),
                    onClick = {
                        val trimmed = newComment.trim()
                        if (trimmed.isEmpty()) return@NessieButton
                        actions.submit("post-comment", session.proj("comments.postError")) {
                            session.exchange(
                                "/api/v1/tasks/${segment(taskId)}/comments",
                                "POST",
                                JSONObject().put("body", trimmed),
                            )
                            onPosted()
                        }
                    },
                    size = NessieButtonSize.Compact,
                )
            }
        }
    }
}
