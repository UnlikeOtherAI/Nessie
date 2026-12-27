package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CalendarManagement(
    session: PageSession, calendars: List<JSONObject>, hasProvider: Boolean, actions: PageActions, focus: (String) -> Unit,
) {
    var name by remember { mutableStateOf("") }
    var project by remember { mutableStateOf("") }
    var rename by remember { mutableStateOf<JSONObject?>(null) }
    var replacement by remember { mutableStateOf("") }
    var remove by remember { mutableStateOf<JSONObject?>(null) }
    val projects = readPage("calendar-projects", actions.version) {
        session.page("/api/v1/tasks/projects").rows("data").filter { it.isNull("archivedAt") }
    }
    NessieSection(title = session.cal("nessie.title")) {
        calendars.forEach { row ->
            Row(verticalAlignment = Alignment.CenterVertically) {
                NessieListRow(session.calendarName(row), Modifier.weight(1f), onClick = { focus(row.id) })
                if (row.optBoolean("canChange") && row.text("kind") != "person") {
                    NessieMoreButton(listOf(listOf(
                        NessieMenuItem(session.cal("nessie.rename")) { rename = row; replacement = row.text("name") },
                        NessieMenuItem(session.cal("nessie.remove"), destructive = true) { remove = row },
                    )), label = session.calendarName(row))
                }
            }
        }
        if (!hasProvider && calendars.none { it.optBoolean("mine") }) {
            PageButton(session.cal("nessie.keepOwn"), actions.busy == null) {
                actions.submit("calendar", session.cal("tryAgain")) {
                    session.post(CALENDARS, JSONObject().put("kind", "person"))
                    actions.refresh()
                }
            }
        }
        NessiePageMargin {
            NessieTextField(name, { name = it }, session.cal("nessie.name"))
        }
        if (projects.failed) NessieErrorState(session.copy("Something went wrong"), onRetry = actions::refresh)
        val available = projects.value.orEmpty()
        if (available.isNotEmpty()) {
            val selected = available.firstOrNull { it.id == project }
            NessieMenu(listOf(listOf(NessieMenuItem(session.cal("nessie.forTeam")) { project = "" }) +
                available.map { row -> NessieMenuItem(row.text("label").ifEmpty { row.text("name") }) { project = row.id } }),
                session.cal("nessie.for")) {
                PageNote(selected?.text("label")?.ifEmpty { selected.text("name") } ?: session.cal("nessie.forTeam"))
            }
        }
        PageButton(session.cal("nessie.create"), name.trim().length in 1..80 && actions.busy == null) {
            actions.submit("calendar", session.cal("tryAgain")) {
                val payload = JSONObject().put("kind", if (project.isEmpty()) "team" else "project").put("name", name.trim())
                if (project.isNotEmpty()) payload.put("projectId", project)
                session.post(CALENDARS, payload)
                name = ""
                actions.refresh()
            }
        }
    }
    rename?.let { row ->
        LaunchedEffect(Unit) { actions.clearError() }
        val leave = { actions.clearError(); rename = null }
        NessieSheet(
            session.cal("nessie.rename"), isPresented = true, onClose = leave,
            confirm = NessieSheetAction(
                session.cal("nessie.save"), replacement.trim().length in 1..80 && actions.busy == null,
                isLoading = actions.busy == "rename",
            ) {
                actions.submit("rename", session.cal("tryAgain")) {
                    val body = JSONObject().put("name", replacement.trim())
                    session.exchange("$CALENDARS/${segment(row.id)}", "PATCH", body)
                    rename = null
                    actions.refresh()
                }
            },
        ) {
            NessieFormField(session.cal("nessie.name")) {
                NessieTextField(replacement, { replacement = it }, session.cal("nessie.name"))
            }
            actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        }
    }
    val removed = remove
    NessieConfirm(
        isPresented = removed != null,
        title = session.copy.text("ClientsCalendar", "nessie.removeAsk", "name" to removed?.let(session::calendarName).orEmpty()),
        confirmTitle = session.cal("nessie.removeConfirm"),
        cancelTitle = session.cal("nessie.cancel"),
        onDismiss = { remove = null },
        onConfirm = {
            if (removed != null) actions.submit("remove", session.cal("tryAgain")) {
                session.exchange("$CALENDARS/${segment(removed.id)}", "DELETE")
                actions.refresh()
            }
        },
    )
}
