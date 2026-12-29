package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.platform.ClipboardManager
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private val PRIORITIES = listOf("low", "medium", "high", "urgent")
private const val SAVE_TICKET = "save-ticket"
private val TicketStore.submittingDraft: Boolean get() = isCreate && actions.busy == SAVE_TICKET

/** The three fields of a ticket a person types into. */
private data class TicketWords(val title: String, val detail: String, val points: String)

/**
 * The ticket sheet for Projects boards & backlog. An open ticket saves each choice as it is made, and
 * its words with Save; a new ticket keeps everything until it is created.
 */
@Composable
internal fun ProjectTicketSheet(
    session: PageSession,
    projectId: String,
    boardId: String,
    columns: List<JSONObject>,
    taskId: String?,
    canWrite: Boolean,
    onClose: () -> Unit,
    /** A ticket this one depends on, or that waits for it, was opened: its id and its project's. */
    onOpenTicket: (String, String) -> Unit = { _, _ -> },
    /** Opens an address of this app once the sheet has closed. */
    onOpenRoute: ((String) -> Unit)? = null,
    /** Opens the sheet for a new ticket of an epic, once this one has closed. */
    onCreateInEpic: ((String) -> Unit)? = null,
    /** The epic a new ticket is being made in, when one asked for it. */
    inEpic: String = "",
    /** Dependencies save on their own, while the sheet stays open. */
    onDependenciesChanged: () -> Unit = {},
    onSaved: () -> Unit,
) {
    val actions = rememberActions()
    val clipboard = LocalClipboardManager.current
    val store = remember(taskId, inEpic) {
        TicketStore(session, actions, projectId, boardId.ifEmpty { null }, taskId, canWrite, inEpic)
    }
    var title by remember(taskId) { mutableStateOf("") }
    var detail by remember(taskId) { mutableStateOf("") }
    var points by remember(taskId) { mutableStateOf("") }
    var adopted by remember(taskId) { mutableStateOf<TicketWords?>(null) }
    var confirmingCancel by remember { mutableStateOf(false) }
    var leaving by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    var copied by remember { mutableStateOf(false) }
    var retries by remember { mutableIntStateOf(0) }
    /** A new ticket's words and choices are kept until it is made; see `TicketNewDraft.kt`. */
    val kept = rememberClientDraftStore(session, "ticket-new:$projectId/$boardId/$inEpic").takeIf { taskId == null }
    var restored by remember(taskId, inEpic) { mutableStateOf(taskId != null) }
    val held = store.held
    val idle = store.editable && !store.writing

    /** The words as typed go to the ticket; the sheet closes once they have landed. */
    fun saveWords(after: () -> Unit) {
        val fallback = session.proj("common.forms.actionFailed")
        actions.submitRecovering(SAVE_TICKET, { session.ticketFailure(it, fallback) }) {
            // An emptied title is held, and the ticket keeps its own.
            val name = title.ifBlank { store.held.text("title") }
            if (store.saveText(name, detail, points.trim().toIntOrNull()) != null) {
                restored = false
                kept?.keepTicket("", "", JSONObject())
                after()
            }
        }
    }

    /**
     * The words as they stand go first, so neither closing nor following a link loses what was typed. A change
     * being sent ends first, so what is saved here is not turned away.
     */
    fun leave(then: () -> Unit) {
        // A failed creation must stay open with the draft and its refusal.
        if (leaving || store.submittingDraft) return
        if (store.writing) {
            leaving = true
            scope.launch {
                snapshotFlow { store.writing }.first { !it }
                leaving = false
                leave(then)
            }
            return
        }
        val nothingToSend = store.isCreate || !store.editable || !store.loaded || adopted == null
        if (nothingToSend) then() else saveWords(then)
    }
    // A field follows the ticket until the person types in it; what is typed is theirs.
    val words = TicketWords(
        held.text("title"), held.text("detail"),
        held.opt("storyPoints")?.takeIf { it is Number }?.toString() ?: "",
    )
    LaunchedEffect(taskId, store.loaded, words) {
        if (!store.loaded || store.isCreate) return@LaunchedEffect
        val before = adopted
        if (before == null || title == before.title) title = words.title
        if (before == null || detail == before.detail) detail = words.detail
        if (before == null || points == before.points) points = words.points
        adopted = words
    }
    LaunchedEffect(taskId, retries) {
        store.onOpenTicket = { id, project -> leave { onOpenTicket(id, project) } }
        store.onOpenRoute = { path ->
            leave {
                onClose()
                onOpenRoute?.invoke(path)
            }
        }
        if (kept != null && !restored) {
            val draft = kept.readTicket()
            title = draft.text("title")
            detail = draft.text("detail")
            points = draft.text("points")
            draft.optJSONObject("choices")?.let { store.draft = it }
        }
        store.load()
        restored = true
    }
    val choices = store.draft.toString()
    LaunchedEffect(title, detail, points, choices) {
        if (restored) kept?.keepTicket(title, detail, store.draft, points)
    }
    LaunchedEffect(copied) {
        if (copied) {
            delay(3_000)
            copied = false
        }
    }

    NessieSheet(
        if (taskId == null) session.proj("boardView.newTask")
        else held.text("key").ifEmpty { session.ticket("taskDialog.details") },
        true,
        onClose = { leave(onClose) },
        size = NessieSheetSize.Large,
        confirm = if (store.loaded && !store.editable) null else NessieSheetAction(
            session.proj("common.save"), enabled = title.isNotBlank() && idle && store.loaded,
            isLoading = actions.busy != null, onClick = { saveWords(onSaved) },
        ),
    ) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        when {
            store.failed -> NessieErrorState(session.ticket("boardView.ticketLoadFailed"), onRetry = { retries++ })
            !store.loaded -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            else -> Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
                TicketSheetWords(
                    store, columns, title, detail, points, { title = it }, { detail = it }, { points = it },
                )
                if (taskId != null) {
                    TicketOrigin(store)
                    TicketLiveUpdates(store)
                    TicketWorkSection(store)
                    TicketLiveVerification(store)
                    ProjectTicketDocuments(session, projectId, taskId, store.editable)
                    TicketPresentedIn(store, taskId)
                    if (store.isEpic) TicketEpicChildren(store, held) { leave { onCreateInEpic?.invoke(held.id) } }
                    TicketEvalsSection(store)
                    key(store.dependenciesRevision) {
                        ProjectTicketDependencies(
                            session = session, taskId = taskId, projectId = projectId, boardId = store.boardId,
                            canWrite = store.editable, onOpen = store.onOpenTicket, onChanged = onDependenciesChanged,
                        )
                    }
                    PlannedEvents(
                        session, "task", taskId, own = true, open = { store.onOpenRoute?.invoke(it) },
                    ) { form, _ ->
                        form.copy(ticket = PlanTicket(taskId, held.text("title")), title = held.text("title"))
                    }
                    TicketAttachmentsSection(store)
                    TicketChecklistSection(store)
                    TicketCommentsSection(store)
                    TicketActivitySection(store)
                    TicketSheetActions(store, clipboard, { copied = true }, onSaved) { confirmingCancel = true }
                    if (copied) {
                        val line = session.ticket("channels.child.call.linkCopied")
                        NessiePageMargin { NessieNotice(line, tone = NessieTone.Success) }
                    }
                }
            }
        }
    }
    if (confirmingCancel) {
        NessieConfirm(
            isPresented = true,
            title = session.ticket("taskDialog.cancelNamed", "title" to session.projTicketTitle(held)),
            message = session.ticket("taskDialog.cancelBody"),
            confirmTitle = session.ticket("taskDialog.cancelTask"), cancelTitle = session.proj("common.cancel"),
            onConfirm = {
                confirmingCancel = false
                store.change(session.ticket("taskDialog.updateStatusError")) {
                    store.setStatus("cancelled")
                    onSaved()
                }
            },
            onDismiss = { confirmingCancel = false },
        )
    }
}

/** The ticket's words, where it sits, how urgent it is and its size, then everything it may wear. */
@Composable
private fun TicketSheetWords(
    store: TicketStore, columns: List<JSONObject>, title: String, detail: String, points: String,
    setTitle: (String) -> Unit, setDetail: (String) -> Unit, setPoints: (String) -> Unit,
) {
    val session = store.session
    val idle = store.editable && !store.writing
    val fail = session.ticket("taskDialog.unknownError")
    val held = store.held
    val external = held.obj("externalLink")
    if (external.text("writeMode") == "read_only") {
        val provider = ticketProvider(external.text("provider"))
        val source = session.ticket("taskDialog.readOnlySource", "provider" to provider)
        NessiePageMargin { NessieNotice(source, tone = NessieTone.Info) }
    }
    val titleLabel = session.ticket("taskDialog.title")
    val canEditWords = store.editable && !store.submittingDraft
    NessiePageMargin {
        NessieFormField(titleLabel, isRequired = true) {
            NessieTextField(title, setTitle, session.ticket("taskDialog.titlePlaceholder"), enabled = canEditWords)
        }
    }
    // The description in Markdown, drawn as it reads; edited with the library's editor by whoever may.
    val descriptionLabel = session.proj("taskDescription.title")
    if (canEditWords) {
        NessiePageMargin { EmailBodyEditor(session, descriptionLabel, detail, change = setDetail) }
    } else if (detail.isNotBlank()) {
        NessieSectionHeader(descriptionLabel)
        NessiePageMargin { TicketMarkdown(store, detail) }
    }
    // The board's columns as the board page already read them, until the store has its own.
    val shown = store.columns.ifEmpty { columns }
    if (!store.isCreate && shown.isNotEmpty()) {
        val current = held.obj("boardPlacement").text("columnId").ifEmpty { held.text("columnId") }
        val columnLabel = session.proj("taskFields.column")
        // A connected source's board takes only the states the ticket's own workflow allows.
        val managed = store.board?.text("managedSourceId").orEmpty()
        val allowed = ticketTargets(shown, held, managed).map { it.id }.toSet()
        val help = if (managed.isEmpty()) "taskFields.columnHelp" else "linearBoards.moveHelp"
        val movable = idle && if (managed.isEmpty()) !TicketBoardModel.isArchived(held)
            else held.text("archivedAt").isEmpty()
        NessiePageMargin {
            NessieFormField(columnLabel, help = session.ticket(help)) {
                if (managed.isEmpty()) NessieSelect(
                    columnLabel, current.takeIf(String::isNotEmpty), { store.change(fail) { store.move(it) } },
                    shown.map { NessieOption(it.id, session.projColumnName(it)) },
                    enabled = movable,
                ) else {
                    // A state the ticket cannot take stays listed, switched off. NessieSelect has no such option.
                    val states = shown.map { column ->
                        NessieMenuItem(session.projColumnName(column), isSelected = column.id == current,
                            enabled = movable && (column.id == current || column.id in allowed),
                            onClick = { store.change(fail) { store.move(column.id) } })
                    }
                    val chosen = shown.firstOrNull { it.id == current }?.let(session::projColumnName) ?: columnLabel
                    NessieMenu(listOf(states), columnLabel) {
                        NessieListRow(chosen, accessory = NessieRowAccessory.Chevron)
                    }
                }
            }
        }
    }
    val priorityLabel = session.proj("taskDialog.priority.label")
    val priority = held.text("priority").ifEmpty { "medium" }
    NessiePageMargin {
        NessieFormField(priorityLabel) {
            NessieSegmentedControl(
                priorityLabel, priority, { store.change(fail) { store.setPriority(it) } },
                PRIORITIES.map { NessieOption(it, session.projPriorityLabel(it)) },
            )
        }
    }
    NessiePageMargin {
        NessieFormField(session.proj("backlog.storyPoints")) {
            NessieTextField(
                points, { setPoints(it.filter(Char::isDigit)) }, "0", enabled = canEditWords,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
        }
    }
    // A ticket outside every board carries no type, epic or labels.
    if (store.isCreate || store.boardId.isNotEmpty()) {
        TicketChoiceFields(store)
        TicketLabelField(store)
    }
    if (!store.isCreate) TicketCustomFields(store)
}

/** What can be done with the ticket as a whole. */
@Composable
private fun TicketSheetActions(
    store: TicketStore, clipboard: ClipboardManager, copied: () -> Unit, onSaved: () -> Unit, askCancel: () -> Unit,
) {
    val session = store.session
    val held = store.held
    val editable = store.editable && !store.writing
    val fail = session.ticket("taskDialog.unknownError")
    val archived = held.text("archivedAt").isNotEmpty()
    val status = held.text("status")
    val target = TicketBoardModel.restoreStatus(status)
    val sourceManaged = store.board?.isNull("managedSourceId") == false
    val canChange = editable && !sourceManaged && held.obj("externalLink").text("writeMode") != "read_only"
    val link = ticketLink(session, store)
    val dev = devTicketPath(held.id)
    val route = store.onOpenRoute
    NessieSection {
        if (link.isNotEmpty()) {
            NessieListRow(
                session.ticket("channels.child.call.copyLink"), leading = NessieRowLeading.Icon(NessieIconName.Link),
            ) {
                clipboard.setText(AnnotatedString(link))
                copied()
            }
        }
        // Where its code is being written. Nobody may follow it without a way to open another screen.
        if (route != null) {
            NessieListRow(
                session.ticket("taskDialog.openInDev"), leading = NessieRowLeading.Icon(NessieIconName.Code),
                accessory = NessieRowAccessory.Chevron, onClick = { route(dev) },
            )
        }
        if (editable && archived) {
            val icon = NessieRowLeading.Icon(NessieIconName.Archive, NessieTone.Accent)
            NessieListRow(session.ticket("taskDialog.unarchive"), leading = icon) {
                store.change(session.ticket("taskDialog.unarchiveError")) { store.setArchived(false) }
            }
        } else if (canChange && target != null) {
            val restore = if (status == "failed") session.ticket("taskDialog.restoreFailed")
            else session.ticket("taskDialog.restoreStatus", "status" to session.projStatusLabel(status))
            NessieListRow(restore, leading = NessieRowLeading.Icon(NessieIconName.Refresh, NessieTone.Accent)) {
                store.change(fail) {
                    store.setStatus(target)
                    onSaved()
                }
            }
        } else if (canChange && status != "done") {
            val icon = NessieRowLeading.Icon(NessieIconName.CloseCircle, NessieTone.Danger)
            NessieListRow(
                session.ticket("taskDialog.cancelTask"), leading = icon, destructive = true, onClick = askCancel,
            )
        }
    }
}

/** Where the ticket opens on the web: its board, or its own page in Dev for a ticket in no project. */
private fun ticketLink(session: PageSession, store: TicketStore): String {
    val origin = session.route.origin.trimEnd('/')
    if (origin.isEmpty()) return ""
    val id = segment(store.taskId.orEmpty())
    val path = if (store.projectId.isEmpty()) "/dev/work/$id" else projPath(store.projectId, "board") + "?task=$id"
    return origin + path
}
