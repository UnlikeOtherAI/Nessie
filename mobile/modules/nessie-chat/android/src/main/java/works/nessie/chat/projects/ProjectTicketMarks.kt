package works.nessie.chat

import org.json.JSONObject
import works.nessie.ui.*

/** The drawing of a ticket's type, the same meaning on every platform (`TASK_TYPE_ICON_MARKS` on the web). */
private val ticketTypeIcons = mapOf(
    "bug" to NessieIconName.Debug,
    "feature" to NessieIconName.Sparkles,
    "epic" to NessieIconName.Zap,
    "task" to NessieIconName.SquareCheck,
    "story" to NessieIconName.Bookmark,
    "chore" to NessieIconName.Tools,
    "improvement" to NessieIconName.TrendingUp,
    "question" to NessieIconName.CircleHelp,
    "risk" to NessieIconName.ShieldAlert,
    "research" to NessieIconName.FlaskConical,
    "design" to NessieIconName.PenTool,
    "release" to NessieIconName.Rocket,
)

/** What a ticket's row starts with: its type's icon, or a plain grey ticket when it has none. */
internal fun projTicketMark(ticket: JSONObject): NessieRowLeading {
    val icon = ticketTypeIcons[ticket.obj("type").text("icon")]
        ?: return NessieRowLeading.Icon(NessieIconName.SquareCheck)
    return NessieRowLeading.Icon(icon, NessieTone.Accent)
}

/** A seeded type is translated; any other name is a person's own word. */
internal fun PageSession.projTypeName(type: JSONObject): String {
    val seeded = type.text("systemNameKey")
    if (seeded.isEmpty()) return type.text("name")
    val key = "taskTypes.system.$seeded"
    val value = proj(key)
    return if (value == key) type.text("name") else value
}

internal fun PageSession.projTicketTitle(ticket: JSONObject): String =
    ticket.text("title").ifEmpty { ticket.text("purpose") }.ifEmpty { proj("task.untitled") }

/** "Waits for 2 unfinished tickets", or nothing. */
internal fun PageSession.projWaitingFor(ticket: JSONObject): String {
    val open = ticket.optInt("openDependencyCount")
    return if (open > 0) projCount("taskDependencies.waitingFor", open) else ""
}

/** What the ticket search is asked: words of two characters or more, or a number, a single digit included. */
internal fun projTicketSearchText(typed: String): String? {
    val text = typed.trim()
    return when {
        text.length >= 2 -> text
        text.isNotEmpty() && text[0] in '1'..'9' -> "#$text"
        else -> null
    }
}

/** A dependency refusal in the reader's words; one plain sentence for any other failure. */
internal fun PageSession.projDependencyFailure(error: Exception): String {
    val failure = error as? PageFailure ?: return proj("taskDependencies.saveError")
    return when (failure.code) {
        "DEPENDENCY_NOT_FOUND" -> proj("taskDependencies.refusal.notFound")
        "DEPENDENCY_SELF" -> proj("taskDependencies.refusal.self")
        "DEPENDENCY_LIMIT" -> proj("taskDependencies.refusal.limit", "limit" to 50)
        "DEPENDENCY_CYCLE" -> {
            val path = failure.details?.rows("path").orEmpty()
            val steps = path.map { it.text("key").ifEmpty { it.text("title") } }.filter(String::isNotEmpty)
            if (steps.size > 1 && steps.size == path.size) {
                proj("taskDependencies.refusal.cyclePath", "path" to steps.joinToString(" → "))
            } else {
                proj("taskDependencies.refusal.cycle")
            }
        }
        else -> proj("taskDependencies.saveError")
    }
}
