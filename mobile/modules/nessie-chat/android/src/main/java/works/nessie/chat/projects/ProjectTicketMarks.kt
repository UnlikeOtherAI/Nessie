package works.nessie.chat

import kotlin.math.abs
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

/** The drawing of a type's mark, for a picker's option; null when the type wears none of the known marks. */
internal fun projTypeIcon(type: JSONObject): NessieIconName? = ticketTypeIcons[type.text("icon")]

/**
 * The design system's tone nearest to a ticket type's own colour, which the web's mark wears (`TaskTypeMark`):
 * nearest by hue among the five coloured tones, and neutral for a colour that is hardly coloured, nearly black or
 * nearly white. Anything that is not `#rrggbb` is neutral too. The same rule is on iOS, in `ProjectTicketMarks.swift`.
 */
internal fun ticketTypeTone(hex: String): NessieTone {
    val digits = hex.drop(1)
    val plain = digits.all { it in '0'..'9' || it.lowercaseChar() in 'a'..'f' }
    val value = if (hex.startsWith("#") && digits.length == 6 && plain) digits.toLongOrNull(16) else null
    if (value == null) return NessieTone.Neutral
    val red = ((value shr 16) and 0xff).toDouble() / 255
    val green = ((value shr 8) and 0xff).toDouble() / 255
    val blue = (value and 0xff).toDouble() / 255
    val high = maxOf(red, green, blue)
    val low = minOf(red, green, blue)
    val lightness = (high + low) / 2
    val spread = high - low
    val coloured = spread > 0 && spread / (1 - abs(2 * lightness - 1)) >= 0.25 && lightness in 0.14..<0.9
    if (!coloured) return NessieTone.Neutral
    val hue = when (high) {
        red -> 60 * ((green - blue) / spread).mod(6.0)
        green -> 60 * ((blue - red) / spread + 2)
        else -> 60 * ((red - green) / spread + 4)
    }
    return when {
        hue < 16 -> NessieTone.Danger
        hue < 86 -> NessieTone.Warning
        hue < 169 -> NessieTone.Success
        hue < 209 -> NessieTone.Info
        hue < 290 -> NessieTone.Accent
        else -> NessieTone.Danger
    }
}

/** What a ticket's row starts with: its type's icon in the tone nearest its colour, or a plain ticket with no type. */
internal fun projTicketMark(ticket: JSONObject): NessieRowLeading {
    val type = ticket.obj("type")
    val icon = ticketTypeIcons[type.text("icon")] ?: return NessieRowLeading.Icon(NessieIconName.SquareCheck)
    return NessieRowLeading.Icon(icon, ticketTypeTone(type.text("color")))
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
