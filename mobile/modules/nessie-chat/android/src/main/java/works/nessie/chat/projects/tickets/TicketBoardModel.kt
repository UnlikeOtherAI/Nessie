package works.nessie.chat

import android.net.Uri
import org.json.JSONObject
import java.util.UUID

/**
 * The choices a person makes about a board rather than in it, as the address holds them: how its
 * tickets are drawn, whose and which kind are shown, and whether archived ones are. The web's
 * `useBoardChrome`, with the same parameter names and values.
 */
internal data class TicketBoardAddress(
    val board: String = "",
    val task: String = "",
    val view: String = "cards",
    val assignee: String = "all",
    val type: String = "all",
    val archived: Boolean = false,
) {
    val filterEmptyKey: String
        get() = when {
            type != "all" && assignee != "all" -> "board.noCardsForFilters"
            type == "none" -> "board.noUntypedCards"
            type != "all" -> "boardTypeFilter.noCards"
            assignee == "unassigned" -> "board.noUnassignedCards"
            else -> "board.noCardsForAssignee"
        }

    /** The address of the project's board with these choices; a default is left out. */
    fun path(projectId: String): String {
        val items = listOfNotNull(
            board.takeIf(String::isNotEmpty)?.let { "board" to it },
            view.takeIf { it != "cards" }?.let { "view" to it },
            assignee.takeIf { it != "all" }?.let { "assignee" to it },
            type.takeIf { it != "all" }?.let { "type" to it },
            ("archived" to "shown").takeIf { archived },
            task.takeIf(String::isNotEmpty)?.let { "task" to it },
        )
        val query = items.joinToString("&") { (name, value) -> "$name=${Uri.encode(value, ":")}" }
        val base = projPath(projectId, "board")
        return if (query.isEmpty()) base else "$base?$query"
    }

    companion object {
        val views = listOf("cards", "lines", "list")

        fun of(uri: Uri): TicketBoardAddress {
            fun asked(name: String) = uri.getQueryParameter(name).orEmpty()
            val who = asked("assignee")
            val named = who in setOf("me", "unassigned") || who.startsWith("user:") || who.startsWith("remote:")
            val kind = asked("type")
            val typed = kind == "none" || runCatching { UUID.fromString(kind) }.isSuccess
            return TicketBoardAddress(
                board = asked("board"),
                task = asked("task").ifEmpty { asked("ticket") },
                view = asked("view").takeIf { it in views } ?: "cards",
                assignee = if (named) who else "all",
                type = if (typed) kind else "all",
                archived = asked("archived") == "shown",
            )
        }
    }
}

/** A person a connected board names who is nobody here. */
internal data class TicketRemotePerson(val value: String, val name: String) {
    companion object {
        fun of(task: JSONObject): TicketRemotePerson? {
            val link = task.obj("externalLink")
            val display = link.text("remoteAssigneeDisplay")
            if (display.isEmpty()) return null
            val external = link.text("remoteAssigneeExternalId").ifEmpty { display }
            return TicketRemotePerson("remote:${link.text("provider")}:$external", display)
        }
    }
}

/** One row of a column or of the list: a ticket, or an epic and its tickets. */
internal sealed interface TicketBoardItem {
    val id: String
    /** The tickets of the column this item holds, the epic's own card first. */
    val taskIds: List<String>

    data class Ticket(val task: JSONObject) : TicketBoardItem {
        override val id get() = task.id
        override val taskIds get() = listOf(task.id)
    }

    /** `card` is the epic's own card when it is one of the tickets drawn. */
    data class Epic(
        override val id: String, val title: String, val progress: JSONObject,
        val card: JSONObject?, val children: List<JSONObject>,
    ) : TicketBoardItem {
        override val taskIds get() = listOfNotNull(card?.id) + children.map { it.id }
    }
}

/** A board read as the page draws it (`board-list-tree.ts` and `kanban-groups.ts` on the web). */
internal class TicketBoardModel(
    val columns: List<JSONObject>,
    /** Every ticket of the read, in the board's own order. */
    val tasks: List<JSONObject>,
    private val epics: List<JSONObject>,
    /** The tickets the filters and the search leave. */
    val visible: List<JSONObject>,
    private val untitled: String,
) {
    /** Cancelled, failed and archived tickets, for the Archived column. */
    val archived: List<JSONObject> get() = visible.filter(::isArchived)

    /**
     * What an epic's group says when the filters hide some of its tickets (web `epicGroupCountSummary`):
     * never a progress of 0/1 over nothing without saying why.
     */
    fun hiddenNote(session: PageSession, group: TicketBoardItem.Epic, shown: Int, filtered: Boolean): String? {
        val across = visible.count { it.text("parentTaskId") == group.id }
        val hidden = group.progress.optInt("total") - across
        if (!filtered || hidden <= 0) return null
        val note = session.projCount("ticketGrouping.hiddenByFilter", hidden)
        if (shown == 0) return note
        return projDetails(session.projCount("ticketGrouping.matchingTicketCount", shown), note)
    }

    private fun isEpic(task: JSONObject) = task.obj("type").text("role") == "epic"

    private fun summary(id: String) = epics.firstOrNull { it.id == id }

    /** The epic a drawn ticket sits under, when the read could name it. */
    private fun parent(task: JSONObject, drawn: List<JSONObject>): String? {
        val parent = task.text("parentTaskId")
        if (parent.isEmpty() || isEpic(task)) return null
        val known = summary(parent) != null || drawn.any { it.id == parent && isEpic(it) }
        return parent.takeIf { known }
    }

    private fun group(id: String, card: JSONObject?, children: List<JSONObject>): TicketBoardItem.Epic {
        val known = summary(id) ?: JSONObject()
        val title = card?.let { it.text("title").ifEmpty { it.text("purpose") } } ?: known.text("title")
        val ordered = children.sortedWith(
            compareBy<JSONObject> { (it.opt("parentPosition") as? Number)?.toInt() ?: Int.MAX_VALUE }
                .thenBy { it.id },
        )
        return TicketBoardItem.Epic(id, title.ifEmpty { untitled }, known.obj("progress"), card, ordered)
    }

    /**
     * One column's rows. An epic is drawn in each column that holds its tickets, and sits where the
     * first of them does.
     */
    fun items(columnId: String): List<TicketBoardItem> {
        val drawn = visible.filterNot(::isArchived)
        val here = drawn.filter { column(it) == columnId }
        val rank = here.mapIndexed { index, task -> task.id to index }.toMap()
        val rows = mutableListOf<Pair<Int, TicketBoardItem>>()
        val seen = mutableSetOf<String>()
        here.forEach { task ->
            val epicId = parent(task, drawn) ?: task.id.takeIf { isEpic(task) }
            if (epicId == null) {
                rows += (rank[task.id] ?: Int.MAX_VALUE) to TicketBoardItem.Ticket(task)
                return@forEach
            }
            if (!seen.add(epicId)) return@forEach
            val children = here.filter { parent(it, drawn) == epicId }
            val card = here.firstOrNull { it.id == epicId }
            val anchor = children.mapNotNull { rank[it.id] }.minOrNull() ?: rank[epicId] ?: Int.MAX_VALUE
            // An epic whose tickets are all elsewhere is drawn with them, not here.
            val elsewhere = children.isEmpty() && drawn.any { parent(it, drawn) == epicId }
            if (!elsewhere) rows += anchor to group(epicId, card, children)
        }
        return rows.sortedBy { it.first }.map { it.second }
    }

    /** The whole board as one list in column order, each epic's tickets under it. */
    fun list(showArchived: Boolean): List<TicketBoardItem> {
        val drawn = visible.filter { showArchived || !isArchived(it) }
        val position = columns.mapIndexed { index, column -> column.id to index }.toMap()
        data class Key(val archived: Boolean, val column: Int, val index: Int)
        fun key(archived: Boolean, column: String, index: Int) =
            Key(archived, position[column] ?: Int.MAX_VALUE, index)
        val rows = mutableListOf<Pair<Key, TicketBoardItem>>()
        val holding = mutableListOf<String>()
        drawn.forEachIndexed { index, task ->
            val epicId = parent(task, drawn)
            if (epicId != null) {
                if (epicId !in holding) holding += epicId
                return@forEachIndexed
            }
            val children = drawn.filter { parent(it, drawn) == task.id }
            val item = if (children.isEmpty()) TicketBoardItem.Ticket(task) else group(task.id, task, children)
            rows += key(isArchived(task), column(task), index) to item
        }
        // An epic that is not a row of its own but holds drawn tickets is drawn for them.
        holding.forEachIndexed { offset, epicId ->
            if (drawn.any { it.id == epicId }) return@forEachIndexed
            val known = summary(epicId) ?: JSONObject()
            val children = drawn.filter { parent(it, drawn) == epicId }
            rows += key(isArchived(known), known.text("columnId"), drawn.size + offset) to
                group(epicId, null, children)
        }
        return rows.sortedWith(
            compareBy<Pair<Key, TicketBoardItem>> { it.first.archived }.thenBy { it.first.column }
                .thenBy { it.first.index },
        ).map { it.second }
    }

    fun targets(task: JSONObject, managedSourceId: String): List<JSONObject> =
        ticketTargets(columns, task, managedSourceId)

    companion object {
        fun restoreStatus(status: String): String? = when (status) {
            "failed" -> "in_progress"
            "cancelled" -> "inbox"
            else -> null
        }

        fun isArchived(task: JSONObject): Boolean =
            task.text("archivedAt").isNotEmpty() || restoreStatus(task.text("status")) != null

        fun column(task: JSONObject): String =
            task.text("columnId").ifEmpty { task.obj("boardPlacement").text("columnId") }

        fun matches(task: JSONObject, address: TicketBoardAddress, userId: String, typeIds: List<String>): Boolean {
            val who = address.assignee
            val passes = when {
                who == "all" -> true
                who == "me" -> task.text("assigneeUserId") == userId
                who == "unassigned" -> task.text("assigneeUserId").isEmpty() &&
                    task.text("assigneeAgentId").isEmpty() && TicketRemotePerson.of(task) == null
                who.startsWith("user:") -> task.text("assigneeUserId") == who.removePrefix("user:")
                else -> TicketRemotePerson.of(task)?.value == who
            }
            if (!passes) return false
            // A type that is not this board's shows the whole board rather than an empty one.
            val type = task.optJSONObject("type")
            return when {
                address.type == "none" -> type == null
                address.type != "all" && (typeIds.isEmpty() || address.type in typeIds) -> type?.id == address.type
                else -> true
            }
        }
    }
}

/**
 * The columns a ticket may be moved to. A board a connected source manages takes only the states of the
 * ticket's own workflow (`managedColumnTargetState`).
 */
internal fun ticketTargets(columns: List<JSONObject>, task: JSONObject, managedSourceId: String): List<JSONObject> {
    if (managedSourceId.isEmpty()) return columns
    val link = task.obj("externalLink")
    if (link.text("sourceId") != managedSourceId) return emptyList()
    val states = link.optJSONArray("validStateIds")
    val valid = (0 until (states?.length() ?: 0)).map { states?.optString(it).orEmpty() }.toSet()
    return columns.filter { column ->
        !column.optBoolean("sourceStateRetired") && column.rows("stateBindings").count {
            it.text("sourceId") == managedSourceId && it.text("externalStateId") in valid
        } == 1
    }
}
