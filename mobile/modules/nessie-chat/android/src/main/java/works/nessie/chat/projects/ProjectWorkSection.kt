package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*
import java.text.SimpleDateFormat
import java.util.Date

private const val WORK_ROW_CAP = 8
private const val HOUR = 3_600_000L

private class WorkQueue(val title: String, val empty: String, val tasks: List<JSONObject>)

private fun overdue(task: JSONObject): Boolean = parseTime(task.text("dueDate"))?.before(Date()) ?: false

/** The reader's own open tickets, else what nobody has picked up, else all open work. */
private fun queueOf(open: List<JSONObject>, userId: String): WorkQueue {
    val mine = open.filter { userId.isNotEmpty() && it.text("assigneeUserId") == userId }
    if (mine.isNotEmpty()) return WorkQueue("yourWork", "nothingAssigned", mine)
    val unclaimed = open.filter { it.text("status") == "inbox" }
    if (unclaimed.isNotEmpty()) return WorkQueue("toDo", "nothingWaiting", unclaimed)
    return WorkQueue("openWork", "nothingOpen", open)
}

/** The due date, or, for a ticket with none, how long ago it last changed. */
private fun PageSession.workWhen(task: JSONObject): String {
    parseTime(task.text("dueDate"))?.let { due ->
        val day = SimpleDateFormat("d MMM", copy.locale).format(due)
        return if (overdue(task)) proj("projectWork.due", "date" to day) else day
    }
    val updated = parseTime(task.text("updatedAt")) ?: return ""
    val hours = ((System.currentTimeMillis() - updated.time).coerceAtLeast(0) / HOUR).toInt()
    val days = hours / 24
    return when {
        hours < 1 -> proj("navigation.meta.ageNow")
        hours < 24 -> projCount("navigation.meta.ageHours", hours)
        days < 7 -> projCount("navigation.meta.ageDays", days)
        days < 364 -> projCount("navigation.meta.ageWeeks", days / 7)
        else -> projCount("navigation.meta.ageYears", days / 365)
    }
}

/**
 * The overview's work card, as the web derives it: what is overdue, urgent, failed or waiting for
 * approval, then the list the reader can act on.
 */
@Composable
internal fun ProjectWorkSection(session: PageSession, projectId: String, tasks: List<JSONObject>) {
    val board = projPath(projectId, "board")
    val open = tasks.filter {
        it.text("archivedAt").isEmpty() && it.text("status") !in setOf("done", "cancelled")
    }
    val queue = queueOf(open, session.route.user)
    val rows = queue.tasks
        .sortedWith(
            compareByDescending<JSONObject> { parseTime(it.text("updatedAt"))?.time ?: 0L }
                .thenBy { it.text("title") },
        )
        .take(WORK_ROW_CAP)
    val more = queue.tasks.size - rows.size
    val exceptions = listOf(
        "overdue" to open.count(::overdue),
        "urgent" to open.count { it.text("priority") == "urgent" },
        "failed" to open.count { it.text("status") == "failed" },
        "awaitingApproval" to open.count { it.text("status") == "awaiting_approval" },
    ).filter { it.second > 0 }

    NessieSection(
        title = session.proj("projectWork." + queue.title) + " · " + queue.tasks.size,
        footer = if (more > 0) session.projCount("projectWork.moreTickets", more) else null,
    ) {
        exceptions.forEach { (key, value) ->
            NessieListRow(
                session.proj("projectWork.$key"), meta = value.toString(),
                accessory = NessieRowAccessory.Chevron, onClick = { session.open(board) },
            )
        }
        if (rows.isEmpty()) {
            NessieListRow(
                session.proj("projectWork.openBoard"), subtitle = session.proj("projectWork.${queue.empty}"),
                accessory = NessieRowAccessory.Chevron, onClick = { session.open(board) },
            )
        }
        rows.forEach { task ->
            val status = session.projStatusLabel(task.text("status"))
            NessieListRow(
                task.text("title").ifEmpty { session.proj("projectWork.untitled") },
                subtitle = listOf(status, session.workWhen(task)).filter { it.isNotEmpty() }.joinToString(" · "),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("$board?task=${segment(task.id)}") },
            )
        }
    }
}
