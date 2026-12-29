package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.util.Date
import works.nessie.ui.*

private const val UNKNOWN = "taskDialog.unknownError"
private const val NOBODY = "nobody"

/**
 * Type, epic, sprint, who holds the ticket and its deadline. Each is a row that opens its choices,
 * and a choice is saved as it is made (docs/standards/ticket-types-and-epics.md for the first three).
 */
@Composable
internal fun TicketChoiceFields(store: TicketStore) {
    val session = store.session
    val scope = rememberCoroutineScope()
    var choosingType by remember { mutableStateOf(false) }
    var choosingSprint by remember { mutableStateOf(false) }
    var choosingAssignee by remember { mutableStateOf(false) }
    var choosingEpic by remember { mutableStateOf(false) }
    var leaves by remember { mutableStateOf<String?>(null) }
    var chosenType by remember { mutableStateOf<String?>(null) }
    val editable = store.editable && !store.writing
    val held = store.held
    val epicName = held.obj("parent").takeIf { it.id.isNotEmpty() && it.id == held.text("parentTaskId") }
        ?.let(session::projTicketTitle)
    val save: (suspend () -> Unit) -> Unit = { store.change(session.ticket(UNKNOWN)) { it() } }

    /** A ticket that becomes an epic leaves its own epic and its sprint: said before it does. */
    fun chooseType(next: String) {
        if (next == store.typeId) return
        val becomesEpic = store.types.firstOrNull { it.id == next }?.text("role") == "epic"
        val sprint = held.text("iterationId").isNotEmpty()
        if (!becomesEpic || store.isEpic || (epicName == null && !sprint)) {
            save { store.setType(next) }
            return
        }
        chosenType = next
        val inside = epicName ?: session.proj("task.untitled")
        leaves = when {
            epicName != null && sprint -> session.ticket("taskDialog.typeLeavesEpicAndSprint", "title" to inside)
            epicName != null -> session.ticket("taskDialog.typeLeavesEpic", "title" to inside)
            else -> session.ticket("taskDialog.typeLeavesSprint")
        }
    }

    NessieSection {
        NessieListRow(
            session.ticket("taskDialog.type"),
            subtitle = store.types.firstOrNull { it.id == store.typeId }?.let(session::projTypeName)
                ?: session.ticket("taskDialog.typeNone"),
            accessory = NessieRowAccessory.Chevron, onClick = if (editable) ({ choosingType = true }) else null,
        )
        store.manageBoard("types")?.let { ManageRow(session.ticket("taskDialog.typeManage"), it) }
        if (!store.isEpic) {
            NessieListRow(
                session.ticket("taskDialog.epic"),
                subtitle = epicName ?: session.ticket("taskDialog.epicNone"),
                accessory = NessieRowAccessory.Chevron, onClick = if (editable) ({ choosingEpic = true }) else null,
            )
            if (epicName != null) {
                NessieListRow(
                    session.ticket("taskDialog.epicOpen"), leading = NessieRowLeading.Icon(NessieIconName.Columns),
                    accessory = NessieRowAccessory.Chevron,
                ) { store.onOpenTicket(held.text("parentTaskId"), store.projectId) }
            }
            if (store.iterations.isNotEmpty() || held.text("iterationId").isNotEmpty()) {
                val sprint = store.iterations.firstOrNull { it.id == held.text("iterationId") }
                NessieListRow(
                    session.ticket("ticket.sprint"),
                    subtitle = sprint?.text("name") ?: session.proj("backlog.backlog"),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = if (editable) ({ choosingSprint = true }) else null,
                )
            }
        }
        val remote = held.obj("externalLink").text("remoteAssigneeDisplay")
        NessieListRow(
            session.ticket("taskDialog.assignee"),
            subtitle = if (TicketAssignee.of(held) == TicketAssignee.Nobody && remote.isNotEmpty()) remote
                else store.assigneeName,
            leading = NessieRowLeading.Avatar(store.assigneeName),
            accessory = NessieRowAccessory.Chevron, onClick = if (editable) ({ choosingAssignee = true }) else null,
        )
        val change: (String?) -> Unit = { day -> save { store.setDeadline(day) } }
        TicketDayRow(store, session.ticket("taskDialog.deadline"), store.deadline, editable, change)
        if (store.vocabularyFailed) {
            TicketFailure(session.proj("boardView.refreshFailed")) { scope.launch { store.readVocabulary() } }
        }
    }

    if (choosingType) {
        val none = NessieOption("", session.ticket("taskDialog.typeNone"))
        NessieSelectSheet(
            session.ticket("taskDialog.type"), true, { choosingType = false },
            listOf(none) + store.types.map { NessieOption(it.id, session.projTypeName(it), icon = projTypeIcon(it)) },
            session.ticket("taskDialog.typeNone"), store.typeId.takeIf(String::isNotEmpty),
        ) {
            choosingType = false
            chooseType(it)
        }
    }
    val current = held.text("iterationId")
    if (choosingSprint) {
        // The current sprint stays among the choices once it is completed.
        val open = store.iterations.filter { it.text("status") != "completed" || it.id == current }
        NessieSelectSheet(
            session.ticket("ticket.sprint"), true, { choosingSprint = false },
            listOf(NessieOption("", session.proj("backlog.backlog"))) +
                open.map { NessieOption(it.id, it.text("name")) },
            session.proj("backlog.noSprints"), current.takeIf(String::isNotEmpty),
        ) {
            choosingSprint = false
            save { store.setSprint(it) }
        }
    }
    if (choosingAssignee) {
        val none = NessieOption(NOBODY, session.ticket("board.assigneeFilter.unassigned"))
        val users = store.people.map {
            NessieOption("user:${it.id}", it.directoryName.ifEmpty { it.id }, icon = NessieIconName.Person)
        }
        val bots = store.agents.map { NessieOption("agent:${it.id}", it.text("name"), icon = NessieIconName.Bot) }
        NessieSelectSheet(
            session.ticket("taskDialog.assignee"), true, { choosingAssignee = false }, listOf(none) + users + bots,
            session.ticket("board.assigneeFilter.unassigned"), TicketAssignee.of(held).key.ifEmpty { NOBODY },
        ) {
            choosingAssignee = false
            save { store.assign(TicketAssignee.of(it)) }
        }
    }
    if (choosingEpic) {
        NessieSheet(session.ticket("taskDialog.epic"), true, { choosingEpic = false }, size = NessieSheetSize.Large) {
            if (held.text("parentTaskId").isNotEmpty()) {
                NessieSection {
                    NessieListRow(
                        session.ticket("taskDialog.epicNone"), leading = NessieRowLeading.Icon(NessieIconName.Close),
                    ) {
                        choosingEpic = false
                        save { store.setEpic(null) }
                    }
                }
            }
            TicketSearchResults(
                session, "isEpic=true&boardId=${segment(store.boardId)}", setOf(store.taskId.orEmpty()),
                selectingEpic = true,
            ) { epic ->
                choosingEpic = false
                save { store.setEpic(epic.id, epic) }
            }
        }
    }
    NessieConfirm(
        isPresented = leaves != null, title = session.ticket("taskDialog.type"),
        confirmTitle = session.proj("common.yes"), cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            leaves = null
            chosenType?.let { next -> save { store.setType(next) } }
        },
        onDismiss = { leaves = null }, message = leaves, destructive = false,
    )
}

/**
 * A whole day of a ticket, its deadline or a field's, with the way to clear it. A day nobody chose shows as a
 * dash, never as today; pressing it chooses today, which the picker then changes.
 */
@Composable
internal fun TicketDayRow(store: TicketStore, name: String, day: String, editable: Boolean, change: (String?) -> Unit) {
    val picked = TicketDay.picked(day)
    if (picked == null) {
        NessieListRow(
            name, accessory = NessieRowAccessory.Value("—"),
            onClick = if (editable) ({ change(TicketDay.localKey(Date())) }) else null,
        )
        return
    }
    NessieRowLayout(
        content = {
            LocalDateTimeRow(
                store.session.copy, name, picked, { change(TicketDay.localKey(it)) }, mode = NessieDateMode.Date,
            )
        },
        trailing = {
            if (editable) {
                NessieIconButton(
                    NessieIconName.Close, store.session.proj("common.delete") + ", " + name,
                    onClick = { change(null) }, size = NessieButtonSize.Compact,
                )
            }
        },
    )
}

/** Only the mirrored source owns this ticket's external labels. Old incompatible ones can be removed. */
internal fun ticketLabelLocked(
    mirrorId: String, readOnly: Boolean, external: Boolean, labelSourceId: String, held: Boolean,
): Boolean {
    if (mirrorId.isEmpty() || !external) return false
    return if (labelSourceId.isNotEmpty() && labelSourceId != mirrorId) !held else readOnly
}

/** The ticket's labels: those of its home board, each with its own colour. Replaced as one set with Done. */
@Composable
internal fun TicketLabelField(store: TicketStore) {
    val session = store.session
    val scope = rememberCoroutineScope()
    var choosing by remember { mutableStateOf(false) }
    var chosen by remember { mutableStateOf(emptySet<String>()) }
    val editable = store.editable && !store.writing
    val worn = store.wornLabels
    val mirror = store.held.obj("externalLink")
    fun lockReason(label: JSONObject): String? {
        val source = label.obj("source")
        val locked = ticketLabelLocked(
            mirror.text("sourceId"), mirror.text("writeMode") == "read_only", label.optBoolean("external"),
            source.text("sourceId"), worn.any { it.id == label.id },
        )
        if (!locked) return null
        val provider = projectsProviderName(source.text("provider").ifEmpty { mirror.text("provider") })
        return session.ticket("taskLabels.ownedBy", "provider" to provider)
    }
    val save: (List<String>) -> Unit = { ids -> store.change(session.ticket(UNKNOWN)) { store.setLabels(ids) } }
    NessieSection {
        NessieListRow(
            session.ticket("taskLabels.title"), subtitle = session.ticket("taskLabels.add").takeIf { worn.isEmpty() },
            leading = NessieRowLeading.Icon(NessieIconName.Bookmark), accessory = NessieRowAccessory.Chevron,
            onClick = if (editable && store.labelsReady) ({
                chosen = worn.map { it.id }.toSet()
                choosing = true
            }) else null,
        )
        store.manageBoard("labels")?.let { ManageRow(session.ticket("taskLabels.manage"), it) }
        if ("labels" in store.failures) {
            TicketFailure(session.ticket("taskLabels.loadError")) { scope.launch { store.readBoardVocabulary() } }
        }
        if (worn.isNotEmpty()) {
            Row(Modifier.padding(NessieSpace.s16), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                worn.forEach { label ->
                    val record = store.labels.firstOrNull { it.id == label.id } ?: label
                    val removable = editable && lockReason(record) == null
                    NessieChip(
                        label.text("name"),
                        onRemove = if (removable) ({ save(worn.map { it.id } - label.id) }) else null,
                    )
                }
            }
        }
    }
    if (choosing) {
        NessieSheet(
            session.ticket("taskLabels.title"), true, { choosing = false }, size = NessieSheetSize.Large,
            confirm = NessieSheetAction(session.ticket("taskDescription.done"), enabled = editable) {
                choosing = false
                save(chosen.toList())
            },
        ) {
            val toggle: (String) -> Unit = { id -> chosen = if (id in chosen) chosen - id else chosen + id }
            TicketOptionResults(
                session, store.actions, store.labels, chosen, toggle, session.proj("labelSettings.empty"),
                create = if (store.editable && store.labelsReady) ({ name ->
                    store.createLabel(name)?.let { id -> chosen = chosen + id }
                }) else null,
                lockReason = ::lockReason,
                mark = { TicketColourDot(it.text("color")) },
            )
        }
    }
}

/** The doorway from a field to the board settings tab that edits what it offers. */
@Composable
private fun ManageRow(title: String, open: () -> Unit) {
    NessieListRow(
        title, leading = NessieRowLeading.Icon(NessieIconName.Settings),
        accessory = NessieRowAccessory.Chevron, onClick = open,
    )
}
