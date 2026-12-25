package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import java.text.DateFormat
import java.text.ParseException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import org.json.JSONObject
import works.nessie.ui.*

private fun wireDays() = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT)

private fun sprintDay(value: String): Date? = if (value.length < 10) {
    null
} else {
    try {
        wireDays().parse(value.take(10))
    } catch (notADay: ParseException) {
        null
    }
}

/** A sprint as its form holds it. An empty id is a sprint that does not exist yet. */
internal data class SprintForm(
    val id: String = "",
    val name: String = "",
    val goal: String = "",
    val start: Date? = null,
    val end: Date? = null,
) {
    constructor(sprint: JSONObject) : this(
        sprint.id, sprint.text("name"), sprint.text("goal"),
        sprintDay(sprint.text("startDate")), sprintDay(sprint.text("endDate")),
    )
}

/** "1 Dec 2026 – 14 Dec 2026", or the one end that is set. */
private fun PageSession.sprintPeriod(sprint: JSONObject): String =
    listOf(sprint.text("startDate"), sprint.text("endDate"))
        .mapNotNull(::sprintDay)
        .joinToString(" – ") { DateFormat.getDateInstance(DateFormat.MEDIUM, copy.locale).format(it) }

internal fun projPoints(task: JSONObject): String =
    if (task.isNull("storyPoints")) "" else task.optInt("storyPoints").toString()

/** One sprint that is planned or running: what it is for, its tickets, and what can be done with it. */
@Composable
internal fun ProjectSprint(
    writer: ProjectWriter,
    sprint: JSONObject,
    tasks: List<JSONObject>,
    canWrite: Boolean,
    row: @Composable (JSONObject) -> Unit,
    onEdit: () -> Unit,
    onFill: () -> Unit,
    onDelete: () -> Unit,
) {
    val session = writer.session
    val status = sprint.text("status").ifEmpty { "planned" }
    val act: (String) -> Unit = { action ->
        writer.change("sprint-${sprint.id}", session.proj("common.forms.actionFailed")) {
            session.exchange(
                "/api/v1/tasks/iterations/${segment(sprint.id)}", "PATCH", JSONObject().put("action", action),
            )
        }
    }
    NessiePageMargin {
        NessieCard {
            NessieCardHeader(
                title = sprint.text("name"),
                status = session.proj("backlog.status.$status"),
                tone = projStatusTone(status),
            )
            val summary = session.proj(
                "backlog.iterationSummary", "done" to sprint.optInt("pointsDone"),
                "total" to sprint.optInt("pointsTotal"), "tasks" to sprint.optInt("taskCount"),
            )
            NessieText(summary, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            val note = projDetails(sprint.text("goal"), session.sprintPeriod(sprint))
            if (note.isNotEmpty()) {
                NessieText(note, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            }
            if (canWrite) {
                NessieButtonRow {
                    if (status == "planned") {
                        NessieButton(
                            session.proj("backlog.start"),
                            onClick = { act("start") },
                            variant = NessieButtonVariant.Primary,
                            size = NessieButtonSize.Compact,
                        )
                    }
                    if (status == "active") {
                        NessieButton(
                            session.proj("backlog.complete"),
                            onClick = { act("complete") },
                            size = NessieButtonSize.Compact,
                        )
                    }
                    NessieButton(
                        session.proj("comments.edit"),
                        onClick = onEdit,
                        variant = NessieButtonVariant.Plain,
                        size = NessieButtonSize.Compact,
                    )
                    NessieButton(
                        session.proj("backlog.delete"),
                        onClick = onDelete,
                        variant = NessieButtonVariant.Plain,
                        size = NessieButtonSize.Compact,
                        destructive = true,
                    )
                }
            }
        }
    }
    NessieSection {
        tasks.forEach { row(it) }
        if (tasks.isEmpty()) {
            NessieEmptyState(session.proj("backlog.noTasksInSprint"), icon = NessieIconName.Checklist)
        }
        if (canWrite) {
            NessieListRow(
                session.proj("backlog.addTickets"),
                leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                onClick = onFill,
            )
        }
    }
}

/** Creates a sprint, or renames one and sets its goal and dates. */
@Composable
internal fun ProjectSprintForm(writer: ProjectWriter, held: SprintForm, close: () -> Unit) {
    val session = writer.session
    var form by remember(held) { mutableStateOf(held) }
    NessiePageMargin {
        NessieFormField(session.proj("backlog.sprintName"), isRequired = true) {
            NessieTextField(form.name, { form = form.copy(name = it) }, session.proj("backlog.newSprintPlaceholder"))
        }
    }
    NessiePageMargin {
        NessieFormField(session.proj("backlog.goal")) {
            NessieTextArea(form.goal, { form = form.copy(goal = it) }, session.proj("backlog.goal"))
        }
    }
    ProjectSprintDate(session.proj("backlog.startDate"), form.start) { form = form.copy(start = it) }
    ProjectSprintDate(session.proj("backlog.endDate"), form.end) { form = form.copy(end = it) }
    val creating = held.id.isEmpty()
    NessiePageMargin {
        NessieButton(
            session.proj(if (creating) "backlog.addSprint" else "common.save"),
            onClick = {
                val body = JSONObject().put("name", form.name.trim())
                val goal = form.goal.trim()
                // A new sprint leaves out what is empty; a held one is told to clear it.
                if (goal.isNotEmpty() || !creating) body.put("goal", goal.ifEmpty { JSONObject.NULL })
                listOf("startDate" to form.start, "endDate" to form.end).forEach { (key, day) ->
                    if (day != null || !creating) body.put(key, day?.let { wireDays().format(it) } ?: JSONObject.NULL)
                }
                writer.change("sprint-form", session.proj("common.forms.actionFailed")) {
                    session.exchange(
                        if (creating) "${writer.path}/iterations" else "/api/v1/tasks/iterations/${segment(held.id)}",
                        if (creating) "POST" else "PATCH",
                        body,
                    )
                    close()
                }
            },
            variant = NessieButtonVariant.Primary,
            fullWidth = true,
            isLoading = writer.actions.busy == "sprint-form",
            enabled = form.name.isNotBlank(),
        )
    }
}

@Composable
private fun ProjectSprintDate(label: String, value: Date?, onChange: (Date?) -> Unit) {
    NessieSection {
        NessieSwitchRow(label, value = value != null, onChange = { on -> onChange(if (on) Date() else null) })
        if (value != null) NessiePageMargin { NessieDateField(label, value = value, onChange = onChange) }
    }
}

/** Picks backlog tickets into a sprint. */
@Composable
internal fun ProjectSprintTickets(
    writer: ProjectWriter, sprintId: String, candidates: List<JSONObject>, close: () -> Unit,
) {
    val session = writer.session
    var chosen by remember(sprintId) { mutableStateOf(emptySet<String>()) }
    NessieSection {
        candidates.forEach { task ->
            NessieSwitchRow(
                session.projTicketTitle(task),
                value = task.id in chosen,
                onChange = { on -> chosen = if (on) chosen + task.id else chosen - task.id },
                detail = task.text("key"),
            )
        }
        if (candidates.isEmpty()) {
            NessieEmptyState(session.proj("backlog.noBacklogTickets"), icon = NessieIconName.Checklist)
        }
    }
    NessiePageMargin {
        NessieButton(
            session.proj("common.add"),
            onClick = {
                writer.change("fill-sprint", session.proj("common.forms.actionFailed")) {
                    try {
                        chosen.sorted().forEach { id ->
                            session.exchange(
                                "/api/v1/tasks/${segment(id)}/iteration", "POST",
                                JSONObject().put("iterationId", sprintId),
                            )
                        }
                        close()
                    } catch (refused: PageFailure) {
                        // Some may have moved before one was refused, so the page is read again.
                        writer.actions.refresh()
                        throw refused
                    }
                }
            },
            variant = NessieButtonVariant.Primary,
            fullWidth = true,
            isLoading = writer.actions.busy == "fill-sprint",
            enabled = chosen.isNotEmpty(),
        )
    }
}

/** What can be done with a ticket from the backlog: open it, estimate it, and move it between sprints. */
@Composable
internal fun ProjectBacklogTicket(
    writer: ProjectWriter, task: JSONObject, sprints: List<JSONObject>, open: () -> Unit,
) {
    val session = writer.session
    val held = projPoints(task)
    var typed by remember(task.id, held) { mutableStateOf(held) }
    val valid = typed.isEmpty() || (typed.toIntOrNull() ?: -1) >= 0
    val path = "/api/v1/tasks/${segment(task.id)}"
    NessieSection {
        NessieListRow(
            session.proj("backlog.openTicket"), accessory = NessieRowAccessory.Chevron, onClick = open,
        )
    }
    NessiePageMargin {
        NessieFormField(session.proj("backlog.storyPoints")) {
            NessieTextField(
                typed, { typed = it }, session.proj("backlog.storyPoints"), hasError = !valid,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
        }
    }
    NessiePageMargin {
        NessieButton(
            session.proj("common.save"),
            onClick = {
                writer.change("points", session.proj("common.forms.actionFailed")) {
                    val points = typed.toIntOrNull() ?: JSONObject.NULL
                    session.exchange(path, "PATCH", JSONObject().put("storyPoints", points))
                }
            },
            fullWidth = true,
            isLoading = writer.actions.busy == "points",
            enabled = valid && typed != held,
        )
    }
    // An epic is in no sprint: its own points would count its tickets' work twice.
    if (task.obj("type").text("role") == "epic") {
        NessiePageMargin { NessieNotice(session.proj("backlog.epicNoSprint"), tone = NessieTone.Info) }
        return
    }
    val choice: @Composable (String, String) -> Unit = { name, id ->
        NessieListRow(
            name,
            accessory = NessieRowAccessory.Check.takeIf { task.text("iterationId") == id },
            onClick = {
                writer.change("move", session.proj("common.forms.actionFailed")) {
                    val value: Any = id.ifEmpty { JSONObject.NULL }
                    session.exchange("$path/iteration", "POST", JSONObject().put("iterationId", value))
                }
            },
        )
    }
    NessieSection(title = session.proj("backlog.moveToSprint")) {
        choice(session.proj("backlog.backlog"), "")
        sprints.forEach { choice(it.text("name"), it.id) }
    }
}
