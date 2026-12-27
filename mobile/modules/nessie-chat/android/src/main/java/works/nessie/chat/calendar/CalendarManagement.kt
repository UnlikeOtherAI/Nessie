package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

internal class CalendarProjects(rows: List<JSONObject>) {
    val open = rows.filter { it.isNull("archivedAt") && it.optBoolean("viewerCanWrite", true) }

    fun allows(selection: String) = selection.isEmpty() || open.any { it.id == selection }
}

@Composable
internal fun CalendarManagement(
    session: PageSession, calendars: List<JSONObject>, hasProvider: Boolean, actions: PageActions, focus: (String) -> Unit,
) {
    var name by remember { mutableStateOf("") }
    var project by remember { mutableStateOf("") }
    var rename by remember { mutableStateOf<JSONObject?>(null) }
    var replacement by remember { mutableStateOf("") }
    var remove by remember { mutableStateOf<JSONObject?>(null) }
    var retry by remember { mutableIntStateOf(0) }
    val projects = readPage("calendar-projects", actions.version + retry) {
        session.page("/api/v1/tasks/projects").rows("data")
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
            NessieTextField(name, { name = it }, session.cal("nessie.name"), enabled = actions.busy == null)
        }
        val available = CalendarProjects(if (projects.failed) emptyList() else projects.value.orEmpty())
        val missing = !available.allows(project)
        val label = session.cal("nessie.for")
        NessiePageMargin {
            NessieFormField(label, error = if (missing && !projects.loading) session.cal("nessie.projectMissing") else null) {
                NessieSelect(
                    session.plan("field.project"), project.takeUnless { missing }, { project = it },
                    listOf(NessieOption("", session.cal("nessie.forTeam"))) + available.open.map { row ->
                        NessieOption(row.id, row.text("label").ifEmpty { row.text("name") })
                    },
                    hasError = missing && !projects.loading, enabled = !projects.loading && actions.busy == null,
                )
            }
        }
        if (projects.loading) NessieSpinner(label = session.cal("nessie.projectsLoading"))
        if (projects.failed) {
            NessieErrorState(session.cal("nessie.projectsFailed"), layout = NessieStateLayout.Inline, onRetry = { retry++ })
        }
        val ready = !projects.loading && !missing && name.trim().length in 1..80 && actions.busy == null
        PageButton(session.cal("nessie.create"), ready) {
            val target = project
            val title = name.trim()
            actions.submit("calendar", session.cal("tryAgain")) {
                val payload = JSONObject().put("kind", if (target.isEmpty()) "team" else "project").put("name", title)
                if (target.isNotEmpty()) payload.put("projectId", target)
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
