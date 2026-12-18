package works.nessie.chat

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.net.Uri
import android.text.format.DateFormat
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Calendar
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
    var who by remember { mutableStateOf(uri.getQueryParameter("assignee")?.takeIf { it == "all" || uuid.matches(it) } ?: "me") }
    var state by remember { mutableStateOf(uri.getQueryParameter("state")?.takeIf { it in taskStates } ?: "open") }
    var size by remember { mutableStateOf(uri.getQueryParameter("limit")?.takeIf { it in pageSizes } ?: "25") }
    val filters = listOf(who, state, size) + referenceKeys.map { uri.getQueryParameter(it).orEmpty() }
    val scope = (listOf(session.route.user, session.route.organization, session.route.team) + filters)
        .joinToString(":") { segment(it) }
    var trail by remember(scope) {
        val cursor = uri.getQueryParameter("cursor").orEmpty()
        val initial = if (uri.getQueryParameter("scope") == scope && cursor.isNotBlank())
            uri.getQueryParameters("trail").takeLast(100) + cursor else emptyList()
        mutableStateOf(initial)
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
            taskStates.forEach { value -> NessieChip(t("tasks.$value"), isSelected = state == value, onClick = { state = value }) }
        }
    }) {
        item { People(session, who, true) { who = it } }
        val response = read.value
        if (response != null) {
            val rows = response.rows("items")
            if (rows.isEmpty()) item { PageNote(t("tasks.empty")) }
            items(rows) { row ->
                val task = row.obj("task")
                val title = task.text("title")
                val due = t.date(task.text("dueDate"))
                NessieListRow(title = title, subtitle = listOf(row.text("clientLabel"), task.text("assigneeName"))
                    .filter(String::isNotEmpty).joinToString(" · "), meta = due, accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open("/comms/tasks/${segment(task.id)}") })
                NessieDivider()
            }
            val next = response.obj("meta").text("nextCursor")
            item {
                NessieChipStrip {
                    if (trail.isNotEmpty()) NessieChip(t("common.pagination.previous"), isSelected = false, onClick = { trail = trail.dropLast(1) })
                    if (next.isNotEmpty()) NessieChip(t("common.pagination.next"), isSelected = false, onClick = { trail = trail + next })
                }
                PageNote(t("common.pagination.itemsPerPage"))
                NessieChipStrip { pageSizes.forEach { n -> NessieChip(n, isSelected = size == n, onClick = { size = n }) } }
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
        if (creating) JSONObject() else session.get("$tasks/${segment(id)}")
    }
    var saved by remember(actions.version, session.route.revision) { mutableStateOf<JSONObject?>(null) }
    val item = saved ?: read.value
    val task = item?.obj("task") ?: JSONObject()
    val ref = if (creating) JSONObject(referenceKeys.associateWith { session.uri.getQueryParameter(it).orEmpty() })
        else task.obj("clientReference")
    val valid = ref.text("provider") in setOf("deepcrm", "hubspot") && ref.text("teamId") == session.route.team &&
        referenceKeys.all { ref.text(it).length in 1..200 && ref.text(it) !in setOf(".", "..") }
    val title = if (creating) t("tasks.add") else task.text("title").ifEmpty { t("tasks.title") }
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
            key(task.id, task.text("status"), task.text("dueDate")) {
                TaskForm(session, task, creating, ref, actions) { saved = it }
            }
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

@Composable
private fun TaskForm(
    session: PageSession, task: JSONObject, creating: Boolean, reference: JSONObject, actions: PageActions,
    save: (JSONObject) -> Unit,
) {
    val t = session.copy
    if (task.text("status") in setOf("done", "cancelled", "failed")) {
        PageNote(t("tasks.status." + task.text("status")))
        return
    }
    var action by rememberSaveable { mutableStateOf(if (creating) "create" else
        session.uri.getQueryParameter("action")?.takeIf { it == "reschedule" || it == "cancel" }.orEmpty()) }
    var title by rememberSaveable { mutableStateOf("") }
    var assignee by rememberSaveable { mutableStateOf(session.route.user) }
    var reason by rememberSaveable(action) { mutableStateOf("") }
    var due by rememberSaveable(action) { mutableStateOf(parseTime(task.text("dueDate")) ?: Date()) }
    var reminder by rememberSaveable(action) { mutableStateOf(parseTime(task.text("remindAt"))) }
    var remind by rememberSaveable(action) { mutableStateOf(creating || reminder != null) }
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
    if (creating) {
        NessieFormField(label = t("tasks.nextStep"), isRequired = true) {
            NessieTextField(value = title, onValueChange = { title = it }, placeholder = "", maxLength = 500, enabled = enabled)
        }
        People(session, assignee, false) { assignee = it }
    }
    if (creating || action == "reschedule") {
        LocalDateTimeRow(t("tasks.newDate"), t, due) { due = it }
        NessieSwitchRow(title = t("tasks.remindOnDate"), value = remind, onChange = { remind = it })
        if (remind) LocalDateTimeRow(t("tasks.reminderTime"), t, reminder ?: due) { reminder = it }
    }
    if (!creating && action in setOf("cancel", "reschedule")) {
        NessieFormField(label = t("tasks.reason")) {
            NessieTextField(value = reason, onValueChange = { reason = it }, placeholder = "", maxLength = 2000, enabled = enabled)
        }
    }
    when (action) {
        "create" -> if (creating) PageButton(t("tasks.add"),
            enabled && assignee.isNotBlank() && title.isNotBlank() && title.length <= 500) { submit("create") }
        "reschedule" -> PageButton(t("tasks.saveDate"), enabled && reason.length <= 2000) { submit("reschedule") }
        "cancel" -> PageButton(t("tasks.confirmCancel"), enabled && reason.length <= 2000) { submit("cancel") }
        else -> {
            PageButton(t("tasks.done"), enabled) { submit("complete") }
            PageButton(t("tasks.reschedule"), enabled) { action = "reschedule" }
            PageButton(t("tasks.cancel"), enabled) { action = "cancel" }
        }
    }
    if (!creating && action in setOf("cancel", "reschedule")) PageButton(t("common.back"), enabled) { action = "" }
}

@Composable
private fun LocalDateTimeRow(label: String, copy: PageCopy, value: Date, update: (Date) -> Unit) {
    val context = LocalContext.current
    var dialog by remember { mutableStateOf<android.app.Dialog?>(null) }
    DisposableEffect(Unit) { onDispose { dialog?.dismiss() } }
    NessieListRow(title = label, subtitle = copy.date(wireTime(value)), onClick = {
        val initial = Calendar.getInstance().apply { time = value }
        dialog = DatePickerDialog(context, { _, year, month, day ->
            dialog = TimePickerDialog(context, { _, hour, minute ->
                update(Calendar.getInstance().apply { clear(); set(year, month, day, hour, minute) }.time)
            }, initial[Calendar.HOUR_OF_DAY], initial[Calendar.MINUTE], DateFormat.is24HourFormat(context)).also { it.show() }
        }, initial[Calendar.YEAR], initial[Calendar.MONTH], initial[Calendar.DAY_OF_MONTH]).also { it.show() }
    })
}
