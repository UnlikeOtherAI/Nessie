package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/**
 * What a board's rows need beside the tickets themselves: the agents' work on them and what the
 * reader may do to them.
 */
internal class TicketBoardRows(
    val session: PageSession,
    val model: TicketBoardModel,
    private val ticketWork: JSONObject,
    val canWrite: Boolean,
    private val managedSourceId: String,
    /** The project's custom fields and the people they may name, for what a card shows. */
    private val fields: List<JSONObject>,
    private val people: List<JSONObject>,
    /** A person or a type is picked, so an epic may hold tickets the board does not show. */
    private val filtered: Boolean,
    /** `lines` draws one line per ticket. */
    private val compact: Boolean,
    val open: (String) -> Unit,
    val move: (TicketBoardMove) -> Unit,
    val addToEpic: (String) -> Unit,
) {
    /** Whose agent works the ticket and where it stands, or why its rule starts nothing. */
    private fun workLine(task: JSONObject): String {
        fun own(name: String) = ticketWork.rows(name).firstOrNull { it.text("taskId") == task.id }
        val lines = mutableListOf<String>()
        own("cards")?.let { lines += TicketWorkWords.cardLabel(session, it) }
        own("delegatedCards")?.let {
            lines += TicketWorkWords.delegatedName(session, it.obj("owner")) + " · " +
                TicketWorkWords.status(session, it.text("status"))
        }
        own("inactiveAssignments")?.rows("rules")?.forEach {
            lines += it.text("name") + " · " + TicketWorkWords.inactiveRuleLabel(session, it)
        }
        return lines.joinToString(" · ")
    }

    /** The key the connected board knows the ticket by. */
    private fun upstream(task: JSONObject): String {
        val link = task.obj("externalLink")
        val key = link.text("externalKey")
        return if (key.isEmpty()) "" else ticketProvider(link.text("provider")) + " " + key
    }

    private fun subtitle(task: JSONObject): String {
        if (compact) {
            return projDetails(task.text("key"), upstream(task), session.ticketEvalLine(task), workLine(task))
        }
        val person = task.text("assigneeName").ifEmpty { TicketRemotePerson.of(task)?.name.orEmpty() }
        val points = task.optInt("storyPoints")
        val state = task.text("liveVerificationState")
        val (comments, files) = session.ticketCountLines(task)
        val facts = projDetails(
            task.text("key"), upstream(task), person, session.projTypeName(task.obj("type")),
            if (points > 0) points.toString() else "", TicketDay.label(task.text("dueDate")),
            if (state.isEmpty()) "" else session.proj("verification.states.$state"),
            session.projWaitingFor(task), comments, files, session.ticketEvalLine(task), workLine(task),
        )
        return listOf(ticketExcerpt(task), ticketChips(task, fields, people), facts)
            .filter(String::isNotEmpty).joinToString("\n")
    }

    private fun steps(make: (TicketStep) -> TicketBoardMove?): List<NessieMenuItem> = listOf(
        TicketStep.Top to "boardMove.top", TicketStep.Up to "boardMove.up",
        TicketStep.Down to "boardMove.down", TicketStep.Bottom to "boardMove.bottom",
    ).mapNotNull { (step, key) ->
        make(step)?.let { change -> NessieMenuItem(session.proj(key), onClick = { move(change) }) }
    }

    /** One ticket, with the places it can be moved to behind its menu. */
    @Composable
    fun TicketRow(task: JSONObject, title: String? = null, order: (TicketStep) -> TicketBoardMove? = { null }) {
        val priority = task.text("priority")
        val name = title ?: session.projTicketTitle(task)
        val movable = canWrite && task.opt("viewerCanEdit") != false && !TicketBoardModel.isArchived(task)
        // A connected source's states the ticket cannot take stay listed, switched off, under the reason.
        val allowed = model.targets(task, managedSourceId).map { it.id }.toSet()
        val others = model.columns.filter { it.id != TicketBoardModel.column(task) }
        val reason = if (others.all { it.id in allowed }) emptyList()
        else listOf(NessieMenuItem(session.ticket("linearBoards.moveHelp"), enabled = false, onClick = {}))
        val columns = if (!movable) emptyList() else reason + others.map { column ->
            NessieMenuItem(session.projColumnName(column), enabled = column.id in allowed, onClick = {
                move(TicketBoardMove.column(task.id, column.id))
            })
        }
        val places = listOf(if (movable) steps(order) else emptyList(), columns).filter { it.isNotEmpty() }
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(end = NessieSpace.s8)) {
            NessieListRow(
                name, modifier = Modifier.weight(1f), subtitle = subtitle(task).ifEmpty { null },
                subtitleLines = if (compact) 2 else 8,
                leading = projTicketMark(task),
                accessory = if (priority.isEmpty()) NessieRowAccessory.Chevron
                else NessieRowAccessory.Pill(session.projPriorityLabel(priority), projStatusTone(priority)),
                isEmphasized = priority == "urgent" || priority == "high",
                onClick = { open(task.id) },
            )
            if (places.isNotEmpty()) TicketRowMenu(session.proj("boardMove.label") + ", " + name, places)
        }
    }

    fun epicNote(group: TicketBoardItem.Epic): String? =
        model.hiddenNote(session, group, group.children.size, filtered)

    fun epicTitle(group: TicketBoardItem.Epic): String {
        val total = group.progress.optInt("total")
        return if (total > 0) "${group.title} · ${group.progress.optInt("done")}/$total" else group.title
    }

    /** One column's rows, each epic in its own group under its name and progress. */
    @Composable
    fun ColumnRows(columnId: String) {
        val items = model.items(columnId)
        if (items.isEmpty()) {
            NessieSection {
                NessieListRow(
                    session.proj("board.noCardsForAssignee"), leading = NessieRowLeading.Icon(NessieIconName.Inbox),
                )
            }
            return
        }
        runs(items).forEach { run ->
            val group = run.firstOrNull() as? TicketBoardItem.Epic
            if (group != null) {
                NessieSection(title = epicTitle(group), footer = epicNote(group)) {
                    group.card?.let { card ->
                        key(card.id) {
                            TicketRow(card) { TicketBoardMove.epic(group.id, it, columnId, items) }
                        }
                    }
                    group.children.forEach { task ->
                        key(task.id) { TicketRow(task) { TicketBoardMove.child(task, it, group) } }
                    }
                }
            } else {
                NessieSection {
                    run.filterIsInstance<TicketBoardItem.Ticket>().forEach { (task) ->
                        key(task.id) { TicketRow(task) { TicketBoardMove.ticket(task, it, items, model) } }
                    }
                }
            }
        }
    }

    /** Tickets in no epic share a section; each epic has its own. */
    fun runs(items: List<TicketBoardItem>): List<List<TicketBoardItem>> {
        val runs = mutableListOf<MutableList<TicketBoardItem>>()
        items.forEach { item ->
            val last = runs.lastOrNull()
            if (item is TicketBoardItem.Ticket && last?.firstOrNull() is TicketBoardItem.Ticket) last.add(item)
            else runs.add(mutableListOf(item))
        }
        return runs
    }
}

/** The List view: the whole board as one list, each epic's tickets folded under it. */
@Composable
internal fun TicketBoardList(rows: TicketBoardRows, showArchived: Boolean) {
    val session = rows.session
    // Every epic starts open; these are the ones folded away.
    var folded by remember { mutableStateOf(emptySet<String>()) }
    val items = rows.model.list(showArchived)
    if (items.isEmpty()) {
        NessieEmptyState(session.ticket("boardList.empty"), icon = NessieIconName.Checklist)
        return
    }
    val groups = items.filterIsInstance<TicketBoardItem.Epic>().map { it.id }
    if (groups.isNotEmpty()) {
        val allFolded = groups.all { it in folded }
        NessiePageMargin {
            NessieLink(
                session.proj(if (allFolded) "boardList.expandAll" else "boardList.collapseAll"),
                onClick = { folded = if (allFolded) emptySet() else groups.toSet() },
            )
        }
    }
    // A list row says which column the ticket stands in.
    @Composable
    fun row(task: JSONObject) {
        val column = rows.model.columns.firstOrNull { it.id == TicketBoardModel.column(task) }
        val name = column?.let { session.projColumnName(it) } ?: session.ticket("boardView.archivedColumn")
        key(task.id) { rows.TicketRow(task, title = session.projTicketTitle(task) + " · " + name) }
    }
    rows.runs(items).forEach { run ->
        val group = run.firstOrNull() as? TicketBoardItem.Epic
        if (group != null) {
            NessieDisclosure(
                rows.epicTitle(group), group.id !in folded,
                { open -> folded = if (open) folded - group.id else folded + group.id },
            ) {
                NessieSection(footer = rows.epicNote(group)) {
                    group.card?.let { row(it) }
                    group.children.forEach { row(it) }
                    if (rows.canWrite) {
                        NessieListRow(
                            session.ticket("boardList.addToEpic", "title" to group.title),
                            leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                            onClick = { rows.addToEpic(group.id) },
                        )
                    }
                }
            }
        } else {
            NessieSection {
                run.filterIsInstance<TicketBoardItem.Ticket>().forEach { (task) -> row(task) }
            }
        }
    }
}
