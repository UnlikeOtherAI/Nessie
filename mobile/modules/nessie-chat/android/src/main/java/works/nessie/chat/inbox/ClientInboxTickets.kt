package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun InboxTicketLinks(
    session: PageSession, base: String, actions: PageActions, liveVersion: Int = 0,
) {
    val path = "$base/tickets"
    val result = readPageWithPolicy(path, actions.version + liveVersion, clearOnAccessLoss = true) { session.get(path) }
    result.value?.rows("tickets")?.forEach { ticket ->
        val project = segment(ticket.text("projectId"))
        val task = ticket.text("taskId")
        if (project.isNotEmpty() && task.isNotEmpty()) PageButton(ticket.text("title")) {
            session.open(clientsQuery("/projects/$project/board", mapOf("task" to task)))
        }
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
