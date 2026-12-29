package works.nessie.chat

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private data class TicketImage(val uri: Uri, val name: String, val mime: String, val id: String? = null)

/** What belongs to one project, and what belongs to one of its boards, in a ticket's choices. */
private val PROJECT_CHOICES = listOf("fieldValues")
private val BOARD_CHOICES = listOf("labelIds", "typeId", "parentTaskId", "parent", "iterationId", "columnId")

private suspend fun ticketImage(context: Context, uri: Uri): TicketImage = withContext(Dispatchers.IO) {
    val provider = context.contentResolver
    val mime = requireNotNull(provider.getType(uri))
    require(mime.startsWith("image/"))
    val name = provider.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    } ?: "image"
    TicketImage(uri, name.replace(Regex("[\\[\\]\\r\\n]"), "_"), mime)
}

/** The choices that still mean something at this destination, stamped with it. */
private fun carried(choices: JSONObject, project: String, board: String): JSONObject {
    val next = JSONObject(choices.toString())
    val sameProject = next.text("projectId") == project
    if (!sameProject) PROJECT_CHOICES.forEach(next::remove)
    if (!sameProject || next.text("boardId") != board) BOARD_CHOICES.forEach(next::remove)
    if (next.text("priority").isEmpty()) next.put("priority", "medium")
    return next.put("projectId", project).put("boardId", board)
}

/**
 * `Create ticket` away from any board: the project and board it goes to, then the same fields a board's
 * new ticket has. Its draft is kept, except for one begun from a message's own words.
 */
@Composable
internal fun NewTicket(
    session: PageSession, initialText: String = "", onClose: () -> Unit = { session.emit("close") },
) {
    val context = LocalContext.current
    val prefs = remember { PersonStore.preferences(context, PersonPreferences.TicketDestinations) }
    val key = session.route.preferenceKey("last")
    val t = session.copy
    val actions = rememberActions()
    val busy = actions.busy != null
    val failure = t("Could not complete this action. Check the details and try again.")
    val kept = rememberClientDraftStore(session, "ticket-new:global").takeIf { initialText.isBlank() }
    var restored by remember { mutableStateOf(kept == null) }
    var title by rememberSaveable { mutableStateOf(initialText.lineSequence().first().take(120)) }
    var summary by rememberSaveable { mutableStateOf("") }
    var detail by rememberSaveable { mutableStateOf(initialText) }
    var choices by remember { mutableStateOf(JSONObject()) }
    var project by rememberSaveable { mutableStateOf(prefs.getString("$key/project", null).orEmpty()) }
    var board by rememberSaveable { mutableStateOf(prefs.getString("$key/board", null).orEmpty()) }
    var images by remember { mutableStateOf(emptyList<TicketImage>()) }
    LaunchedEffect(kept) {
        if (kept == null || restored) return@LaunchedEffect
        val draft = kept.readTicket()
        if (draft.length() > 0) {
            title = draft.text("title")
            summary = draft.text("purpose")
            detail = draft.text("detail")
            choices = draft.obj("choices")
        }
        restored = true
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) actions.submit("images", t("Could not read the selected file.")) {
            val selected = uris.distinct().filter { uri -> images.none { it.uri == uri } }.take(10 - images.size)
            images = images + selected.map { ticketImage(context, it) }
        }
    }
    // Only active projects the person may write to are offered, as on the web (`writableTicketProjects`).
    val projects = readPage(key, actions.version) {
        session.page("/api/v1/tasks/projects").rows("data")
            .filter { it.opt("viewerCanWrite") != false && it.text("archivedAt").isEmpty() }
    }
    val writable = projects.value.orEmpty()
    val pid = writable.firstOrNull { it.id == project }?.id ?: writable.firstOrNull()?.id.orEmpty()
    val boards = readPage(pid, actions.version) {
        if (pid.isEmpty()) emptyList()
        else session.page("/api/v1/tasks/projects/${segment(pid)}/boards").rows("data")
            .filter { it.isNull("managedSourceId") }
    }
    val live = boards.value.orEmpty()
    // The chosen board while it is live, else the project's default board (`resolveTicketBoardId`).
    val bid = (live.firstOrNull { it.id == board } ?: live.firstOrNull { it.optBoolean("isDefault") }
        ?: live.firstOrNull())?.id.orEmpty()
    val store = remember(pid, bid, restored) {
        if (!restored || pid.isEmpty() || bid.isEmpty()) null
        else TicketStore(session, actions, pid, bid, null, true).also { it.draft = carried(choices, pid, bid) }
    }
    LaunchedEffect(store) { store?.load() }
    val drafted = store?.draft?.toString()
    LaunchedEffect(drafted) { if (store != null && drafted != null) choices = JSONObject(drafted) }
    val chosen = choices.toString()
    LaunchedEffect(title, summary, detail, chosen) {
        if (restored) kept?.keepTicket(title, detail, choices, purpose = summary)
    }
    val allowed = !busy && title.isNotBlank() && store?.loaded == true && ticketDestinationReady(projects, boards)

    fun choose(projectId: String, boardId: String) {
        project = projectId
        board = boardId
        prefs.edit().putString("$key/project", projectId).putString("$key/board", boardId).apply()
    }
    fun close() {
        if (busy) return
        val uploaded = images.mapNotNull { it.id }
        if (uploaded.isEmpty()) onClose() else actions.submit("discard", failure) {
            for (id in uploaded) homeOptional { session.exchange("/api/attachments/" + segment(id), "DELETE") }
            onClose()
        }
    }
    fun create() {
        val ticket = store ?: return
        if (!allowed) return
        actions.submitRecovering("ticket", { session.ticketFailure(it, failure) }) {
            for (index in images.indices) {
                val image = images[index]
                if (image.id != null) continue
                val id = session.upload(image.uri.toString(), image.name, image.mime).id
                require(id.isNotBlank())
                images = images.toMutableList().apply { set(index, image.copy(id = id)) }
            }
            val description = (listOf(detail.trim()) + images.map {
                "![" + it.name + "](/api/attachments/" + segment(requireNotNull(it.id)) + ")"
            }).filter(String::isNotBlank).joinToString("\n\n")
            ticket.setDraft("purpose", summary.trim())
            ticket.setDraft("attachmentIds", JSONArray(images.map { it.id }))
            val made = ticket.saveText(title, description, null)
            restored = false
            kept?.keepTicket("", "", JSONObject())
            images = emptyList()
            choose(pid, bid)
            if (initialText.isNotBlank()) onClose()
            val task = made?.let { "?task=" + segment(it) }.orEmpty()
            session.open("/projects/" + segment(pid) + "/board" + task)
        }
    }

    NessieSheet(
        t("New ticket"), true, ::close, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(t("Create"), enabled = allowed, isLoading = busy, onClick = ::create),
    ) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        when {
            projects.failed -> NessieErrorState(session.proj("directory.error"), onRetry = actions::refresh)
            projects.value == null -> NessieSpinner(label = t("Loading…"))
            writable.isEmpty() -> NessiePageMargin {
                NessieNotice(session.proj("taskDialog.noWritableDestination"), tone = NessieTone.Warning)
            }
            else -> {
                val projectLabel = session.proj("taskDialog.project")
                NessiePageMargin {
                    NessieFormField(projectLabel, isRequired = true) {
                        NessieSelect(
                            projectLabel, pid, { choose(it, "") },
                            writable.map { NessieOption(it.id, it.text("name")) }, enabled = !busy,
                        )
                    }
                }
                if (boards.failed) {
                    TicketFailure(session.proj("taskDialog.boardsLoadError"), actions::refresh)
                } else if (live.size > 1) {
                    val boardLabel = session.proj("taskDialog.board")
                    NessiePageMargin {
                        NessieFormField(boardLabel, isRequired = true) {
                            NessieSelect(
                                boardLabel, bid, { choose(pid, it) },
                                live.map {
                                    val name = listOf(it.text("iconEmoji"), session.projBoardName(it))
                                    NessieOption(it.id, name.filter(String::isNotEmpty).joinToString(" "))
                                },
                                enabled = !busy,
                            )
                        }
                    }
                }
                NessiePageMargin {
                    NessieFormField(session.ticket("taskDialog.title"), isRequired = true) {
                        val placeholder = session.ticket("taskDialog.titlePlaceholder")
                        NessieTextField(title, { title = it }, placeholder, enabled = !busy)
                    }
                }
                NessiePageMargin {
                    NessieFormField(session.proj("taskDialog.excerpt")) {
                        val placeholder = session.proj("taskDialog.excerptPlaceholder")
                        NessieTextArea(summary, { summary = it }, placeholder, minLines = 2, enabled = !busy)
                    }
                }
                if (store != null) NewTicketChoices(store)
                else if (boards.initialLoading) NessieSpinner(label = t("Loading…"))
                NessiePageMargin {
                    NessieFormField(t("Description")) {
                        NessieTextArea(detail, { detail = it }, "", enabled = !busy)
                    }
                }
                images.forEach { image ->
                    NessieListRow(
                        image.name, subtitle = t("Remove"), destructive = true,
                        onClick = if (busy) null else ({
                            actions.submit("remove", failure) {
                                image.id?.let { session.exchange("/api/attachments/" + segment(it), "DELETE") }
                                images = images - image
                            }
                        }),
                    )
                }
                NessiePageMargin {
                    NessieButton(
                        t("Add image"), { picker.launch(arrayOf("image/*")) },
                        icon = NessieIconName.Image, enabled = !busy && images.size < 10,
                    )
                }
            }
        }
    }
}

/** How urgent it is, then everything the board's own new ticket offers, the project's fields included. */
@Composable
private fun NewTicketChoices(store: TicketStore) {
    val session = store.session
    if (!store.loaded) {
        NessieSpinner(label = session.copy("Loading…"))
        return
    }
    val label = session.proj("taskDialog.priority.label")
    val fail = session.ticket("taskDialog.unknownError")
    NessiePageMargin {
        NessieFormField(label) {
            NessieSegmentedControl(
                label, store.held.text("priority").ifEmpty { "medium" },
                { store.change(fail) { store.setPriority(it) } },
                listOf("low", "medium", "high", "urgent").map { NessieOption(it, session.projPriorityLabel(it)) },
            )
        }
    }
    TicketChoiceFields(store)
    TicketLabelField(store)
    TicketCustomFields(store)
}
