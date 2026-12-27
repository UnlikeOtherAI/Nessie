package works.nessie.chat

import org.json.JSONObject
import java.util.Locale
import java.util.UUID

/** Words from the ticket catalogue (`Tickets.xcstrings`), with `{{placeholder}}` substitution. */
internal fun PageSession.ticket(key: String, vararg values: Pair<String, Any?>): String =
    copy.text("Tickets", key, *values)

internal fun PageSession.ticketCount(key: String, count: Int, vararg values: Pair<String, Any?>): String {
    val form = when {
        count == 1 -> "one"
        copy.locale.language == "cs" && count in 2..4 -> "few"
        else -> "other"
    }
    return ticket("${key}_$form", "count" to count, *values)
}

/** A write the server refused, in the reader's words; by its status for any other, never the server's. */
internal fun PageSession.ticketFailure(error: Exception, fallback: String): String {
    val failure = error as? PageFailure ?: return fallback
    val details = failure.details
    return when (failure.code) {
        "TICKET_CREATE_UNCONFIRMED" -> ticket("taskDialog.createUnconfirmed")
        "PARENT_NOT_FOUND" -> ticket("taskHierarchy.parentNotFound")
        "PARENT_NOT_EPIC" -> ticket("taskHierarchy.parentNotEpic")
        "EPIC_CANNOT_HAVE_PARENT" -> ticket("taskHierarchy.epicCannotHaveParent")
        "PARENT_OTHER_BOARD" -> ticket("taskHierarchy.parentOtherBoard")
        "PARENT_CLOSED" -> ticket("taskHierarchy.parentClosed")
        "EPIC_HAS_CHILDREN" -> if (details != null && details.text("field") == "columnId") {
            ticketCount("taskHierarchy.epicHasChildrenMoving", details.optInt("count"))
        } else ticketCount("taskHierarchy.epicHasChildren", details?.optInt("count") ?: 0)
        "EPIC_NOT_IN_ITERATION" -> ticket("taskHierarchy.epicNotInIteration")
        "ASSIGNEE_NOT_LINKED" -> ticket("taskDialog.assigneeNotLinked")
        "SOURCE_MANAGED_COLUMN_REQUIRED" -> ticket("linearBoards.moveHelp")
        else -> copy.formRefusal(failure, fallback)
    }
}

/** Who holds a ticket: a person, an agent, or nobody. */
internal sealed interface TicketAssignee {
    data object Nobody : TicketAssignee
    data class User(val id: String) : TicketAssignee
    data class Agent(val id: String) : TicketAssignee

    val key: String
        get() = when (this) {
            Nobody -> ""
            is User -> "user:$id"
            is Agent -> "agent:$id"
        }

    companion object {
        fun of(task: JSONObject): TicketAssignee = when {
            task.text("assigneeAgentId").isNotEmpty() -> Agent(task.text("assigneeAgentId"))
            task.text("assigneeUserId").isNotEmpty() -> User(task.text("assigneeUserId"))
            else -> Nobody
        }

        fun of(key: String): TicketAssignee = when {
            key.startsWith("user:") -> User(key.substringAfter(':'))
            key.startsWith("agent:") -> Agent(key.substringAfter(':'))
            else -> Nobody
        }
    }
}

/** What a connected board is called. Its name is a brand's own, the same in every language. */
internal fun ticketProvider(provider: String): String = when (provider) {
    "jira" -> "Jira"
    "linear" -> "Linear"
    "trello" -> "Trello"
    "github" -> "GitHub"
    else -> provider
}

/** A day on the wire, "2026-12-24": deadlines are whole UTC days, read and written in UTC. */
internal object TicketDay {
    private fun utc() = java.util.TimeZone.getTimeZone("UTC")

    fun key(raw: String): String = parseTime(raw)?.let { date ->
        java.text.SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { timeZone = utc() }.format(date)
    }.orEmpty()

    /** The day a picker chose, in the device's own zone. */
    fun localKey(date: java.util.Date): String =
        java.text.SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(date)

    /** A picker's date for a day: noon of that same day in the device's own zone; null for none. */
    fun picked(key: String): java.util.Date? = runCatching {
        java.text.SimpleDateFormat("yyyy-MM-dd HH", Locale.ROOT).parse("$key 12")
    }.getOrNull()

    /** The instant a day stands for: midnight UTC; null for a day that is none. */
    fun instant(key: String): String? = key.takeIf(String::isNotEmpty)?.let { "${it}T00:00:00.000Z" }

    fun label(raw: String): String = parseTime(raw)?.let { date ->
        java.text.DateFormat.getDateInstance(java.text.DateFormat.MEDIUM, Locale.getDefault())
            .apply { timeZone = utc() }.format(date)
    }.orEmpty()

    fun past(raw: String): Boolean {
        val day = key(raw)
        val today = java.text.SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { timeZone = utc() }
        return day.isNotEmpty() && day < today.format(java.util.Date())
    }
}

/** The first eight characters of an id: what a row shows when nobody can be named. */
internal fun ticketShortId(id: String): String =
    if (runCatching { UUID.fromString(id) }.isSuccess) id.take(8) else id
