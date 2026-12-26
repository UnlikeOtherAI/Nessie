package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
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
    val scope = rememberCoroutineScope()
    val drafting = remember(base, anchor) { InboxTicketDraft(scope) }
    val uploads = remember(base, anchor) { InboxTicketFiles() }
    val context = LocalContext.current
    // The project and board of the last ticket are offered first, as on iOS.
    val destinations = remember(context) { PersonStore.preferences(context, PersonPreferences.TicketDestinations) }
    val projectKey = session.route.preferenceKey("clients/project")
    val boardKey = session.route.preferenceKey("clients/board/$project")
    var suggestion by remember(base, anchor, project, board) { mutableStateOf<JSONObject?>(null) }
    var checkedFiles by remember(base, anchor, project, board) { mutableStateOf<Set<String>>(emptySet()) }
    val projects = readPage("inbox-ticket-projects", actions.version) {
        session.page("/api/v1/tasks/projects").rows("data")
            .filter { it.opt("viewerCanWrite") != false && it.text("archivedAt").isEmpty() }
    }
    val editable = pending == null && actions.busy == null && !drafting.running
    val boards = if (project.isNotEmpty()) readPage(project, actions.version) {
        session.page("/api/v1/tasks/projects/${segment(project)}/boards").rows("data")
            .filter { it.text("managedSourceId").isEmpty() }
    } else Read(loading = false)
    val previousBoard = remember(boardKey) { destinations.getString(boardKey, null) }
    val selectedBoard = boards.value?.firstOrNull { it.id == board }
        ?: boards.value?.firstOrNull { it.id == previousBoard }
        ?: boards.value?.firstOrNull { it.optBoolean("isDefault") } ?: boards.value?.firstOrNull()
    val members = if (project.isNotEmpty()) readPage("ticket-members" to project, actions.version) {
        session.page("/api/v1/tasks/projects/${segment(project)}/members").rows("data")
    } else Read(loading = false)
    val boardRoot = if (project.isNotEmpty() && selectedBoard != null)
        "/api/v1/tasks/projects/${segment(project)}/boards/${segment(selectedBoard.id)}" else ""
    val types = if (boardRoot.isNotEmpty()) readPage("ticket-types" to boardRoot, actions.version) {
        session.get("$boardRoot/types").rows("types")
    } else Read(loading = false)
    val boardLabels = if (boardRoot.isNotEmpty()) readPage("ticket-labels" to boardRoot, actions.version) {
        session.get("$boardRoot/labels").rows("labels")
    } else Read(loading = false)
    val typeRows = types.value.orEmpty()
    val isEpicType = typeRows.firstOrNull { it.id == type }?.text("role") == "epic"
    val ready = selectedBoard != null && types.value != null && boardLabels.value != null
    val empty = title.isBlank() && purpose.isBlank() && detail.isBlank()
    fun requestDraft(instruction: String) {
        val input = JSONObject().put("projectId", project).put("boardId", selectedBoard?.id)
        if (anchor.isNotEmpty()) input.put("anchorMessageId", anchor)
        if (instruction.isNotEmpty()) input.put("instruction", instruction)
        drafting.ask(session, "$base/ticket-draft", input) { result ->
            val draft = result.obj("draft")
            suggestion = result
            title = draft.text("title")
            purpose = draft.text("purpose")
            detail = draft.text("detail")
            // The draft's type fills the picker, so what the person then chooses is what the ticket gets.
            type = draft.text("typeId").takeIf { id -> typeRows.any { it.id == id } }.orEmpty()
            priority = draft.text("priority").ifEmpty { priority }
            checkedFiles = result.rows("files").filter { it.optBoolean("suggested") }
                .map { it.text("attachmentId") }.filter(String::isNotEmpty).toSet()
        }
    }
    LaunchedEffect(projects.value) {
        val rows = projects.value.orEmpty()
        if (project.isNotEmpty() || rows.isEmpty()) return@LaunchedEffect
        val previous = destinations.getString(projectKey, null)
        project = (rows.firstOrNull { it.id == previous } ?: rows.first()).id
    }
    LaunchedEffect(boardRoot, ready) {
        if (ready && empty && pending == null && !drafting.asked) requestDraft("")
    }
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
        if (projects.failed || boards.failed || types.failed || boardLabels.failed) {
            NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
        }
        if (editable) {
            InboxChoice(projects.value?.firstOrNull { it.id == project }?.ticketLabel()
                ?: session.inbox("tickets.projectRequired"), projects.value.orEmpty().map { row ->
                row.ticketLabel() to {
                    project = row.id
                    destinations.edit().putString(projectKey, row.id).apply()
                }
            })
            if (!boards.value.isNullOrEmpty()) InboxChoice(selectedBoard?.ticketLabel()
                ?: session.inbox("projects.taskDialog.board"), boards.value.orEmpty().map { row ->
                row.ticketLabel() to {
                    board = row.id
                    destinations.edit().putString(boardKey, row.id).apply()
                }
            })
            InboxChoice(session.inbox("projects.taskDialog.priority.$priority"),
                listOf("low", "medium", "high", "urgent").map { value ->
                    session.inbox("projects.taskDialog.priority.$value") to { priority = value }
                })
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
            InboxTicketDraftControls(session, drafting, suggestion?.obj("draft")?.text("language"), empty, ready,
                ::requestDraft)
        } else if (drafting.running) InboxTicketDrafting(session, drafting)
        NessieTextField(title, { title = it }, session.inbox("ticketTitle"), enabled = editable)
        NessieTextArea(purpose, { purpose = it }, session.inbox("ticketSummary"), enabled = editable)
        NessieTextArea(detail, { detail = it }, session.inbox("ticketDescription"), enabled = editable)
        val offered = suggestion?.rows("files").orEmpty()
        if (offered.isNotEmpty()) PageNote(session.inbox("tickets.files"))
        offered.forEach { file ->
            val id = file.text("attachmentId")
            if (id.isNotEmpty()) NessieListRow(file.text("name"), isSelected = id in checkedFiles, onClick = {
                if (editable) checkedFiles = if (id in checkedFiles) checkedFiles - id else checkedFiles + id
            })
        }
        InboxTicketUploads(session, uploads, editable)
        projects.value?.firstOrNull { it.id == project }?.let { destination ->
            PageNote(session.inbox(if (checkedFiles.isEmpty()) "tickets.audience" else "tickets.audienceWithFiles",
                "project" to destination.ticketLabel()))
        }
        PageButton(session.inbox(if (pending == null) "tickets.create" else "tickets.retry"),
            actions.busy == null && !drafting.running && !uploads.uploading &&
                (pending != null || selectedBoard != null && title.isNotBlank())) {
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
                        if (uploads.rows.isNotEmpty()) put("attachmentIds", JSONArray(uploads.rows.map { it.id }))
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
        PageButton(session.inbox("tickets.cancel"), actions.busy == null && pending == null, onClick = close)
    }
}

/** A project, board, type and label have a name; an epic is a ticket and has a title. */
private fun JSONObject.ticketLabel() = text("label").ifEmpty { text("name") }.ifEmpty { text("title") }
