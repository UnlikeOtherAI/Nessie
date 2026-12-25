package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.*
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Date
import java.util.TimeZone

private const val tasks = "/api/v1/comms/tasks"
private val referenceKeys = listOf("provider", "teamId", "objectId", "recordId")
private val pageSizes = listOf("10", "25", "50", "100")
private val taskStates = listOf("open", "overdue", "history")
private val uuid = Regex("[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}")

@Composable
private fun People(session: PageSession, selected: String, filters: Boolean, choose: (String) -> Unit) {
    val t = session.copy
    var revision by remember { mutableIntStateOf(0) }
    val people = readPage(session.route.owner, revision) { session.page("$tasks/people").rows("data") }
    PageNote(t("tasks.assignee"))
    if (people.failed) PageButton(t("common.retry")) { revision++ }
    NessieChipStrip {
        if (filters) {
            NessieChip(t("tasks.mine"), isSelected = selected == "me", onClick = { choose("me") })
            NessieChip(t("tasks.everyone"), isSelected = selected == "all", onClick = { choose("all") })
        }
        people.value?.forEach { person ->
            NessieChip(person.text("displayName").ifEmpty { t("tasks.person") }, isSelected = selected == person.id, onClick = { choose(person.id) })
        }
    }
}

@Composable
internal fun TasksPage(session: PageSession) {
    val t = session.copy
    val actions = rememberActions()
    val uri = session.uri
    val who = uri.getQueryParameter("assignee")?.takeIf { it == "all" || uuid.matches(it) } ?: "me"
    val state = uri.getQueryParameter("state")?.takeIf { it in taskStates } ?: "open"
    val size = uri.getQueryParameter("limit")?.takeIf { it in pageSizes } ?: "25"
    val filters = listOf(who, state, size) + referenceKeys.map { uri.getQueryParameter(it).orEmpty() }
    val scope = (listOf(session.route.user, session.route.organization, session.route.team) + filters)
        .joinToString(":") { segment(it) }
    val cursor = uri.getQueryParameter("cursor").orEmpty()
    val trail = if (uri.getQueryParameter("scope") == scope && cursor.isNotBlank())
        uri.getQueryParameters("trail").takeLast(100) + cursor else emptyList()

    // The host replaces this history entry. Back from a record keeps the same queue.
    fun show(assignee: String = who, status: String = state, limit: String = size, cursors: List<String> = emptyList()) {
        val address = uri.buildUpon().clearQuery().appendQueryParameter("assignee", assignee)
            .appendQueryParameter("state", status).appendQueryParameter("limit", limit)
        referenceKeys.forEach { name ->
            uri.getQueryParameter(name)?.let { address.appendQueryParameter(name, it) }
        }
        if (cursors.isNotEmpty()) {
            address.appendQueryParameter("cursor", cursors.last()).appendQueryParameter("scope", scope)
                .appendQueryParameter("page", cursors.size.toString())
            cursors.dropLast(1).forEach { address.appendQueryParameter("trail", it) }
        }
        session.open(address.toString())
    }
    val query = Uri.parse(tasks).buildUpon().appendQueryParameter("state", state)
        .appendQueryParameter("assignee", who).appendQueryParameter("limit", size)
    trail.lastOrNull()?.let { query.appendQueryParameter("cursor", it) }
    for (name in listOf("provider", "objectId", "recordId")) {
        uri.getQueryParameter(name)?.takeIf { it.isNotEmpty() }?.let { query.appendQueryParameter(name, it) }
    }
    val path = query.toString()
    val read = readPage(path, actions.version) { session.get(path) }
    PageList(session, t("tasks.title"), actions, read, t("tasks.loadFailed"), controls = {
        NessieChipStrip {
            taskStates.forEach { value -> NessieChip(t("tasks.$value"), isSelected = state == value, onClick = { if (state != value) show(status = value) }) }
        }
    }) {
        item { People(session, who, true) { if (who != it) show(assignee = it) } }
        val response = read.value
        if (response != null) {
            val rows = response.rows("items")
            if (rows.isEmpty()) item { NessieEmptyState(t("tasks.empty")) }
            items(rows) { row ->
                val task = row.obj("task")
                val title = task.text("title")
                // Past its date and still to be done, as the web marks it.
                val overdue = parseTime(task.text("dueDate"))?.before(Date()) == true &&
                    task.text("status") !in setOf("done", "cancelled")
                val date = t.date(task.text("dueDate"))
                val due = if (overdue) t("tasks.overdue") + " · " + date else date
                NessieListRow(title = title, subtitle = listOf(row.text("clientLabel"), task.text("assigneeName"))
                    .filter(String::isNotEmpty).joinToString(" · "), meta = due, accessory = NessieRowAccessory.Chevron,
                    destructive = overdue, onClick = { session.open("/comms/tasks/${segment(task.id)}") })
                NessieDivider()
            }
            val next = response.obj("meta").text("nextCursor")
            item {
                NessieChipStrip {
                    if (trail.isNotEmpty()) NessieChip(t("common.pagination.previous"), isSelected = false, onClick = { show(cursors = trail.dropLast(1)) })
                    if (next.isNotEmpty()) NessieChip(t("common.pagination.next"), isSelected = false, onClick = { show(cursors = trail + next) })
                }
                PageNote(t("common.pagination.itemsPerPage"))
                NessieChipStrip { pageSizes.forEach { n -> NessieChip(n, isSelected = size == n, onClick = { if (size != n) show(limit = n) }) } }
                PageNote(t("tasks.createHint"))
            }
        }
    }
}

@Composable
internal fun TaskDetailPage(session: PageSession) {
    val t = session.copy
    val id = session.uri.lastPathSegment.orEmpty()
    val creating = id == "new"
    val actions = rememberActions()
    val read = readPage(session.route.owner, actions.version) {
        if (creating) JSONObject() else try {
            session.get("$tasks/${segment(id)}")
        } catch (refused: PageFailure) {
            if (refused.detail?.optString("code") != "CLIENT_TASK_NOT_FOUND") throw refused
            JSONObject().put("ticketOnly", true)
        }
    }
    // A ticket no client has is the board's own ticket.
    if (read.value?.optBoolean("ticketOnly") == true) return TicketByIdPage(session, id)
    var saved by remember(actions.version, session.route.revision) { mutableStateOf<JSONObject?>(null) }
    val item = saved ?: read.value
    val task = item?.obj("task") ?: JSONObject()
    val ref = if (creating) JSONObject(referenceKeys.associateWith { session.uri.getQueryParameter(it).orEmpty() })
        else task.obj("clientReference")
    val valid = ref.text("provider") in setOf("deepcrm", "hubspot") && ref.text("teamId") == session.route.team &&
        referenceKeys.all { ref.text(it).length in 1..200 && ref.text(it) !in setOf(".", "..") }
    val title = if (creating) t("tasks.add") else task.text("title").ifEmpty { t("tasks.title") }
    val draft = remember(session.route.owner, id, item != null) { TaskDraft(session, creating, task) }
    PageList(session, title, actions, read, t("tasks.loadFailed")) {
        if (item == null) return@PageList
        if (!valid) {
            item { PageNote(t("tasks.createHint")) }
            return@PageList
        }
        item(key = "task-form") {
            NessieListRow(title = item.text("clientLabel").ifEmpty { t("tasks.openRecord") },
                accessory = NessieRowAccessory.Chevron, onClick = {
                    session.open("/comms/records/" + referenceKeys.joinToString("/") { segment(ref.text(it)) })
                })
            if (!creating) {
                NessieListRow(title = task.text("title"), subtitle = task.text("assigneeName"))
                NessieListRow(title = t("tasks.due"), subtitle = t.date(task.text("dueDate")))
                NessieListRow(title = t("tasks.reminder"), subtitle = t.date(task.text("remindAt")).ifEmpty { t("tasks.none") })
            }
            PageNote(t("tasks.timezone").replace("{{timezone}}", TimeZone.getDefault().id))
            TaskForm(session, task, creating, ref, actions, draft) { saved = it }
        }
        val history = item.rows("history").filter { it.text("eventType") in setOf("created", "schedule_changed", "status_changed") }
        if (history.isNotEmpty()) item { PageNote(t("tasks.history")) }
        items(history) { event ->
            val payload = event.obj("payload")
            val from = t.date(payload.obj("from").text("dueDate"))
            val to = t.date(payload.obj("to").text("dueDate"))
            val status = payload.text("to")
            val details = listOf(listOf(from, to).filter(String::isNotEmpty).joinToString(" → "),
                if (status.isEmpty()) "" else t("tasks.status.$status"), payload.text("reason"))
            NessieListRow(title = t("tasks.events." + event.text("eventType")),
                subtitle = details.filter(String::isNotEmpty).joinToString(" · "), meta = t.date(event.text("createdAt")))
        }
    }
}

// The owner outlives lazy list items and credential changes. Never share a draft between teams.
private class TaskDraft(session: PageSession, creating: Boolean, task: JSONObject) {
    var action by mutableStateOf(if (creating) "create" else
        session.uri.getQueryParameter("action")?.takeIf { it == "reschedule" || it == "cancel" }.orEmpty())
    var title by mutableStateOf("")
    var assignee by mutableStateOf(session.route.user)
    var reason by mutableStateOf("")
    var due by mutableStateOf(parseTime(task.text("dueDate")) ?: Date())
    var reminder by mutableStateOf(parseTime(task.text("remindAt")))
    var remind by mutableStateOf(creating || reminder != null)

    fun edit(change: String, current: JSONObject) {
        action = change
        reason = ""
        due = parseTime(current.text("dueDate")) ?: Date()
        reminder = parseTime(current.text("remindAt"))
        remind = reminder != null
    }
}

@Composable
private fun TaskForm(
    session: PageSession, task: JSONObject, creating: Boolean, reference: JSONObject, actions: PageActions,
    draft: TaskDraft, save: (JSONObject) -> Unit,
): Unit = with(draft) {
    val t = session.copy
    if (task.text("status") in setOf("done", "cancelled", "failed")) {
        PageNote(t("tasks.status." + task.text("status")))
        return@with
    }
    val enabled = actions.busy == null

    fun submit(change: String) {
        actions.submit(change, t("tasks.saveFailed")) {
            val body = JSONObject()
            if (creating) body.put("title", title.trim()).put("assigneeUserId", assignee).put("clientReference", reference)
            else body.put("action", change)
            if (creating || change == "reschedule") {
                body.put("dueDate", wireTime(due))
                body.put("remindAt", if (remind) wireTime(reminder ?: due) else JSONObject.NULL)
            }
            if (!creating && reason.isNotBlank()) body.put("reason", reason)
            val result = session.post(if (creating) tasks else "$tasks/${segment(task.id)}", body)
            val id = result.getJSONObject("task").getString("id")
            if (creating) session.open("/comms/tasks/${segment(id)}")
            else { action = ""; save(result) }
        }
    }
    if (!enabled) {
        NessieSpinner(label = t("Loading…"))
        return@with
    }
    if (creating) {
        NessieFormField(modifier = Modifier.padding(horizontal = NessieSpace.s16), label = t("tasks.nextStep"), isRequired = true) {
            NessieTextField(modifier = Modifier.semantics { contentDescription = t("tasks.nextStep") },
                value = title, onValueChange = { title = it }, placeholder = "", maxLength = 500, enabled = enabled)
        }
        People(session, assignee, false) { assignee = it }
    }
    if (creating || action == "reschedule") {
        LocalDateTimeRow(t, t("tasks.newDate"), due, { due = it }, NessieDateMode.DateTime)
        NessieSwitchRow(title = t("tasks.remindOnDate"), value = remind, onChange = { remind = it })
        if (remind) LocalDateTimeRow(t, t("tasks.reminderTime"), reminder ?: due, { reminder = it },
            NessieDateMode.DateTime)
    }
    if (!creating && action in setOf("cancel", "reschedule")) {
        NessieFormField(modifier = Modifier.padding(horizontal = NessieSpace.s16), label = t("tasks.reason")) {
            NessieTextField(modifier = Modifier.semantics { contentDescription = t("tasks.reason") },
                value = reason, onValueChange = { reason = it }, placeholder = "", maxLength = 2000, enabled = enabled)
        }
    }
    when (action) {
        "create" -> if (creating) PageButton(t("tasks.add"),
            enabled && assignee.isNotBlank() && title.isNotBlank() && title.length <= 500) { submit("create") }
        "reschedule" -> PageButton(t("tasks.saveDate"), enabled && reason.length <= 2000) { submit("reschedule") }
        "cancel" -> PageButton(t("tasks.confirmCancel"), enabled && reason.length <= 2000) { submit("cancel") }
        else -> {
            PageButton(t("tasks.done"), enabled) { submit("complete") }
            PageButton(t("tasks.reschedule"), enabled) { edit("reschedule", task) }
            PageButton(t("tasks.cancel"), enabled) { edit("cancel", task) }
        }
    }
    if (!creating && action in setOf("cancel", "reschedule")) PageButton(t("common.back"), enabled) { edit("", task) }
}
