package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID
import works.nessie.ui.*

private fun today(): String =
    SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(Date())

@Composable
internal fun InboxTicketLinks(
    session: PageSession, base: String, actions: PageActions, liveVersion: Int = 0,
) {
    val path = "$base/tickets"
    val result = readPageWithPolicy(path, actions.version + liveVersion, clearOnAccessLoss = true) { session.get(path) }
    val data = result.value ?: return
    data.rows("tickets").forEach { ticket ->
        val project = segment(ticket.text("projectId"))
        val task = ticket.text("taskId")
        PageNote(session.inbox("tickets.chip", "title" to ticket.text("title")))
        val triage = ticket.text("triage")
        if (triage.isNotEmpty()) {
            val status = ticket.text("status")
            val key = "task.status.$status"
            val standing = session.inbox(key).takeIf { it != key } ?: status.replace('_', ' ')
            PageNote(session.inbox("triage.$triage") + " · " + standing)
            PageNote(session.inbox("triage.${triage}Help"))
        }
        if (project.isNotEmpty() && task.isNotEmpty()) PageButton(session.inbox("tickets.open")) {
            session.open(clientsQuery("/projects/$project/board", mapOf("task" to task)))
        }
    }
    val hidden = data.optInt("hidden")
    if (hidden > 0) {
        val form = when {
            hidden == 1 -> "one"
            session.copy.locale.language == "cs" && hidden in 2..4 -> "few"
            else -> "other"
        }
        PageNote(session.inbox("tickets.hidden_$form", "count" to hidden))
    }
}

@Composable
internal fun InboxTicketEditor(
    session: PageSession, base: String, anchor: String, actions: PageActions, close: () -> Unit,
) {
    val store = rememberClientDraftStore(session, JSONArray(listOf("ticket", base, anchor)).toString())
    RestoredClientRequest(session, store) { saved ->
        TicketEditor(session, base, anchor, actions, store, saved, close)
    }
}

@Composable
private fun TicketEditor(
    session: PageSession, base: String, anchor: String, actions: PageActions, store: ClientDraftStore,
    saved: JSONObject?, close: () -> Unit,
) {
    var project by remember(base, anchor) { mutableStateOf(saved?.text("projectId") ?: "") }
    var board by remember(base, anchor, project) { mutableStateOf(saved?.text("boardId") ?: "") }
    var priority by remember(base, anchor) { mutableStateOf(saved?.text("priority") ?: "medium") }
    var title by remember(base, anchor) { mutableStateOf(saved?.text("title") ?: "") }
    var purpose by remember(base, anchor) { mutableStateOf(saved?.text("purpose") ?: "") }
    var detail by remember(base, anchor) { mutableStateOf(saved?.text("detail") ?: "") }
    var type by remember(base, anchor, project, board) { mutableStateOf("") }
    var assignee by remember(base, anchor, project) { mutableStateOf("") }
    var labels by remember(base, anchor, project, board) { mutableStateOf<Set<String>>(emptySet()) }
    var parent by remember(base, anchor, project, board) { mutableStateOf("") }
    var hasDue by remember(base, anchor) { mutableStateOf(false) }
    var due by remember(base, anchor) { mutableStateOf(today()) }
    var epicSearch by remember(base, anchor, project, board) { mutableStateOf("") }
    var epics by remember(base, anchor, project, board) { mutableStateOf<List<JSONObject>>(emptyList()) }
    var pending by remember(base, anchor) { mutableStateOf(saved) }
    var instruction by remember(base, anchor) { mutableStateOf("") }
    var suggestion by remember(base, anchor, project, board) { mutableStateOf<JSONObject?>(null) }
    var checkedFiles by remember(base, anchor, project, board) { mutableStateOf<Set<String>>(emptySet()) }
    val projects = readPage("inbox-ticket-projects", actions.version) { session.page("/api/v1/tasks/projects").rows("data") }
    val editable = pending == null && actions.busy == null
    val boards = if (project.isNotEmpty()) readPage(project, actions.version) {
        session.page("/api/v1/tasks/projects/${segment(project)}/boards").rows("data")
            .filter { it.text("managedSourceId").isEmpty() }
    } else Read(loading = false)
    val selectedBoard = boards.value?.firstOrNull { it.id == board } ?: boards.value?.firstOrNull { it.optBoolean("isDefault") }
        ?: boards.value?.firstOrNull()
    val members = if (project.isNotEmpty()) readPage("ticket-members" to project, actions.version) {
        session.page("/api/v1/tasks/projects/${segment(project)}/members").rows("data")
    } else Read(loading = false)
    val boardRoot = if (project.isNotEmpty() && selectedBoard != null)
        "/api/v1/tasks/projects/${segment(project)}/boards/${segment(selectedBoard.id)}" else ""
    val types = if (boardRoot.isNotEmpty()) readPage("ticket-types" to boardRoot, actions.version) {
        session.page("$boardRoot/types").rows("data")
    } else Read(loading = false)
    val boardLabels = if (boardRoot.isNotEmpty()) readPage("ticket-labels" to boardRoot, actions.version) {
        session.page("$boardRoot/labels").rows("data")
    } else Read(loading = false)
    val typeRows = types.value.orEmpty()
    val isEpicType = typeRows.firstOrNull { it.id == type }?.text("role") == "epic"
    // Epic search, debounced like iOS; a task becomes the parent when chosen.
    LaunchedEffect(boardRoot, epicSearch) {
        epics = emptyList()
        if (boardRoot.isEmpty()) return@LaunchedEffect
        kotlinx.coroutines.delay(200)
        runCatching {
            session.page(clientsQuery("/api/v1/tasks/search", mapOf(
                "boardId" to selectedBoard?.id, "query" to epicSearch.trim().takeIf { it.length >= 2 }.orEmpty(),
                "isEpic" to "true", "limit" to "25"))).rows("data")
        }.onSuccess { if (session.active()) epics = it }
    }
    NessieSection(title = session.inbox("tickets.create")) {
        if (projects.failed || boards.failed) NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
        if (editable) {
            InboxChoice(projects.value?.firstOrNull { it.id == project }?.ticketLabel()
                ?: session.inbox("tickets.projectRequired"), projects.value.orEmpty().map { row ->
                row.ticketLabel() to { project = row.id }
            })
            if (!boards.value.isNullOrEmpty()) InboxChoice(selectedBoard?.ticketLabel()
                ?: session.inbox("projects.taskDialog.board"), boards.value.orEmpty().map { row ->
                row.ticketLabel() to { board = row.id }
            })
            InboxChoice(session.inbox("projects.taskDialog.priority.$priority"),
                listOf("low", "medium", "high", "urgent").map { value ->
                    session.inbox("projects.taskDialog.priority.$value") to { priority = value }
                })
            val typeRows = types.value.orEmpty()
            if (typeRows.isNotEmpty()) InboxChoice(
                typeRows.firstOrNull { it.id == type }?.ticketLabel()
                    ?: session.inbox("projects.taskDialog.typeNone"),
                listOf(session.inbox("projects.taskDialog.typeNone") to { type = "" }) +
                    typeRows.map { row -> row.ticketLabel() to { type = row.id } })
            val people = members.value.orEmpty()
            if (people.isNotEmpty()) InboxChoice(
                people.firstOrNull { it.text("userId") == assignee }
                    ?.let { it.text("displayName").ifEmpty { it.text("email") } }
                    ?: session.inbox("reader.unassigned"),
                listOf(session.inbox("reader.unassigned") to { assignee = "" }) + people.map { person ->
                    val name = person.text("displayName").ifEmpty { person.text("email") }
                    name to { assignee = person.text("userId") }
                })
            if (selectedBoard != null && !isEpicType) {
                var epicOpen by rememberSaveable(selectedBoard.id) { mutableStateOf(false) }
                NessieDisclosure(session.inbox("projects.taskDialog.epic"),
                    epicOpen || parent.isNotEmpty(),
                    { epicOpen = it }, detail = epics.firstOrNull { it.id == parent }?.ticketLabel()
                    ?.takeIf { parent.isNotEmpty() }) {
                    NessieSearchField(epicSearch, { epicSearch = it },
                        placeholder = session.inbox("search.label"))
                    if (parent.isNotEmpty()) PageButton(session.inbox("projects.taskDialog.epicNone")) { parent = "" }
                    epics.forEach { epic ->
                        NessieListRow(epic.ticketLabel(), isSelected = epic.id == parent,
                            accessory = NessieRowAccessory.Chevron, onClick = { parent = epic.id })
                    }
                }
            }
            val labelRows = boardLabels.value.orEmpty()
            if (labelRows.isNotEmpty()) {
                var labelsOpen by rememberSaveable(selectedBoard?.id) { mutableStateOf(false) }
                NessieDisclosure(session.inbox("ticketLabels"), labelsOpen, { labelsOpen = it }) {
                    labelRows.forEach { row ->
                        NessieSwitchRow(row.ticketLabel(), labels.contains(row.id), { on ->
                            labels = if (on) labels + row.id else labels - row.id
                        })
                    }
                }
            }
            NessieSwitchRow(session.inbox("projects.taskDialog.deadline"), hasDue, { on -> hasDue = on })
            if (hasDue) NessieDateField(session.inbox("projects.taskDialog.deadline"),
                SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).parse(due) ?: Date(), { date ->
                    due = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(date)
                }, mode = NessieDateMode.Date)
            if (selectedBoard != null) {
                NessieTextArea(instruction, { instruction = it }, session.inbox("tickets.instructionLabel"))
                if (title.isBlank() && purpose.isBlank() && detail.isBlank()) {
                    PageButton(session.inbox("tickets.draftWithAi")) {
                        actions.submit("ticket-draft", session.inbox("tickets.retry")) {
                            val input = JSONObject().put("projectId", project).put("boardId", selectedBoard.id)
                            if (anchor.isNotEmpty()) input.put("anchorMessageId", anchor)
                            if (instruction.isNotBlank()) input.put("instruction", instruction)
                            val result = session.post("$base/ticket-draft", input)
                            val draft = result.obj("draft")
                            suggestion = result
                            title = draft.text("title")
                            purpose = draft.text("purpose")
                            detail = draft.text("detail")
                            priority = draft.text("priority").ifEmpty { priority }
                            checkedFiles = result.rows("files").filter { it.optBoolean("suggested") }
                                .map { it.text("attachmentId") }.filter(String::isNotEmpty).toSet()
                        }
                    }
                }
            }
        }
        NessieTextField(title, { title = it }, session.inbox("ticketTitle"), enabled = editable)
        NessieTextArea(purpose, { purpose = it }, session.inbox("ticketSummary"), enabled = editable)
        NessieTextArea(detail, { detail = it }, session.inbox("ticketDescription"), enabled = editable)
        suggestion?.rows("files")?.forEach { file ->
            val id = file.text("attachmentId")
            if (id.isNotEmpty()) NessieListRow(file.text("name"), isSelected = id in checkedFiles, onClick = {
                if (editable) checkedFiles = if (id in checkedFiles) checkedFiles - id else checkedFiles + id
            })
        }
        PageButton(session.inbox(if (pending == null) "tickets.create" else "tickets.retry"),
            actions.busy == null && (pending != null || selectedBoard != null && title.isNotBlank())) {
            actions.submit("ticket", session.inbox("tickets.retry")) {
                val existing = pending
                if (existing != null && session.get("$base/tickets").rows("tickets").any {
                        it.text("taskId").equals(existing.text("requestId"), true)
                    }) {
                    store.clear()
                    actions.refresh()
                    close()
                    return@submit
                }
                val request = existing ?: JSONObject().put("requestId", UUID.randomUUID().toString())
                    .put("projectId", project).put("boardId", selectedBoard?.id).put("priority", priority)
                    .put("title", title.trim()).put("purpose", purpose).put("detail", detail)
                    .put("conversationAttachmentIds", JSONArray(checkedFiles.toList())).apply {
                        if (type.isNotEmpty()) put("typeId", type)
                        if (assignee.isNotEmpty()) put("assigneeUserId", assignee)
                        if (labels.isNotEmpty()) put("labelIds", JSONArray(labels.toList()))
                        if (parent.isNotEmpty() && !isEpicType) put("parentTaskId", parent)
                        if (hasDue) put("dueDate", due)
                        val span = suggestion?.optJSONObject("span")
                        if (span != null) put("span", span)
                        else if (anchor.isNotEmpty()) put("span", JSONObject()
                            .put("fromMessageId", anchor).put("toMessageId", anchor))
                        suggestion?.obj("draft")?.text("typeId")?.takeIf(String::isNotEmpty)?.let { put("typeId", it) }
                    }
                store.save(request)
                pending = request
                val created = try {
                    session.post("$base/tickets", request)
                } catch (error: PageFailure) {
                    if (existing == null && error.code in setOf("HTTP_400", "HTTP_422")) {
                        store.clear()
                        pending = null
                    }
                    throw error
                }
                check(created.id.equals(request.text("requestId"), true))
                store.clear()
                pending = null
                actions.refresh()
                close()
            }
        }
        PageButton(session.inbox("tickets.cancel"), editable, close)
    }
}

private fun JSONObject.ticketLabel() = text("label").ifEmpty { text("name") }
