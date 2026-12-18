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
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Date

private data class TicketChoices(val projects: List<JSONObject>, val owners: List<NessieOption<String>>)
private data class BoardChoices(val types: List<JSONObject>, val labels: List<JSONObject>)
private data class TicketImage(val uri: Uri, val name: String, val mime: String, val id: String? = null)

private suspend fun PageSession.ticketChoices() = coroutineScope {
    val projects = async { page("/api/v1/tasks/projects").rows("data") }
    val people = async { homeOptional { page("/api/v1/tasks/assignees").rows("data") }.orEmpty() }
    val agents = async { homeOptional { page("/api/v1/agents").rows("data") }.orEmpty() }
    TicketChoices(projects.await(), listOf(NessieOption("", copy("Unassigned"))) +
        people.await().map { NessieOption("user:" + it.id, it.directoryName) } +
        agents.await().map { NessieOption("agent:" + it.id, it.directoryName, icon = NessieIconName.Bot) })
}

private suspend fun ticketImage(context: Context, uri: Uri): TicketImage = withContext(Dispatchers.IO) {
    val provider = context.contentResolver
    val mime = requireNotNull(provider.getType(uri))
    require(mime.startsWith("image/"))
    val name = provider.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
        if (it.moveToFirst()) it.getString(0) else null
    } ?: "image"
    TicketImage(uri, name.replace(Regex("[\\[\\]\\r\\n]"), "_"), mime)
}

@Composable
internal fun NewTicket(session: PageSession, initialText: String = "", onClose: () -> Unit = { session.emit("close") }) {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("ticket-destinations", Context.MODE_PRIVATE) }
    val key = session.route.preferenceKey("last")
    val t = session.copy
    val actions = rememberActions()
    val busy = actions.busy != null
    val failure = t("Could not complete this action. Check the details and try again.")
    val choices = readPage(key, actions.version) { session.ticketChoices() }
    var title by rememberSaveable { mutableStateOf(initialText.lineSequence().first().take(120)) }
    var summary by rememberSaveable { mutableStateOf("") }
    var detail by rememberSaveable { mutableStateOf(initialText) }
    var project by rememberSaveable { mutableStateOf(prefs.getString("$key/project", null).orEmpty()) }
    var board by rememberSaveable { mutableStateOf(prefs.getString("$key/board", null).orEmpty()) }
    var type by rememberSaveable { mutableStateOf("") }
    var priority by rememberSaveable { mutableStateOf("medium") }
    var owner by rememberSaveable { mutableStateOf("") }
    var deadline by rememberSaveable { mutableStateOf(false) }
    var due by rememberSaveable { mutableLongStateOf(System.currentTimeMillis() + 86_400_000L) }
    var labels by rememberSaveable { mutableStateOf(listOf<String>()) }
    var images by remember { mutableStateOf(emptyList<TicketImage>()) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isNotEmpty()) actions.submit("images", t("Could not read the selected file.")) {
            val selected = uris.distinct().filter { uri -> images.none { it.uri == uri } }.take(10 - images.size)
            images = images + selected.map { ticketImage(context, it) }
        }
    }
    val availableProjects = choices.value?.projects.orEmpty()
    val pid = availableProjects.firstOrNull { it.id == project }?.id ?: availableProjects.firstOrNull()?.id.orEmpty()
    val prefix = "/api/v1/tasks/projects/" + segment(pid) + "/boards"
    val boards = readPage(pid, actions.version) {
        if (pid.isEmpty()) emptyList() else session.page(prefix).rows("data").filter { it.isNull("managedSourceId") }
    }
    val availableBoards = boards.value.orEmpty()
    val bid = availableBoards.firstOrNull { it.id == board }?.id ?: availableBoards.firstOrNull()?.id.orEmpty()
    val fields = readPage(pid to bid, actions.version) {
        if (bid.isEmpty()) BoardChoices(emptyList(), emptyList()) else coroutineScope {
            val types = async { session.get(prefix + "/" + segment(bid) + "/types").rows("types") }
            val tags = async { session.get(prefix + "/" + segment(bid) + "/labels").rows("labels") }
            BoardChoices(types.await(), tags.await())
        }
    }
    val currentType = type.takeIf { id -> fields.value?.types?.any { it.id == id } == true }.orEmpty()
    val currentLabels = fields.value?.labels.orEmpty().filter { it.id in labels }.map { it.id }
    val allowed = !busy && title.isNotBlank() && pid.isNotBlank() && bid.isNotBlank() && !fields.loading &&
        !fields.failed && !choices.failed && !boards.failed
    fun clearSelection() { type = ""; labels = emptyList() }
    fun close() {
        if (busy) return
        val uploaded = images.mapNotNull { it.id }
        if (uploaded.isEmpty()) onClose() else actions.submit("discard", failure) {
            for (id in uploaded) homeOptional { session.exchange("/api/attachments/" + segment(id), "DELETE") }
            onClose()
        }
    }
    fun create() {
        if (!allowed) return
        val body = JSONObject().put("title", title.trim()).put("projectId", pid).put("boardId", bid)
            .put("priority", priority)
        if (summary.isNotBlank()) body.put("purpose", summary.trim())
        if (currentType.isNotBlank()) body.put("typeId", currentType)
        if (currentLabels.isNotEmpty()) body.put("labelIds", JSONArray(currentLabels))
        if (owner.isNotBlank()) body.put(if (owner.startsWith("agent:")) "assigneeAgentId" else "assigneeUserId",
            owner.substringAfter(':'))
        if (deadline) body.put("dueDate", wireTime(Date(due)))
        actions.submit("ticket", failure) {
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
            if (description.isNotEmpty()) body.put("detail", description)
            if (images.isNotEmpty()) body.put("attachmentIds", JSONArray(images.map { it.id }))
            val result = session.post("/api/v1/tasks", body)
            images = emptyList()
            prefs.edit().putString("$key/project", pid).putString("$key/board", bid).apply()
            if (initialText.isNotBlank()) onClose()
            session.open("/projects/" + segment(pid) + "/board" + if (result.id.isBlank()) "" else "?task=" + segment(result.id))
        }
    }
    NessieSheet(t("New ticket"), true, ::close, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(t("Create"), enabled = allowed, isLoading = busy, onClick = ::create)) {
        if (choices.failed || boards.failed || fields.failed) NessieErrorState(failure, onRetry = actions::refresh)
        if (choices.loading || boards.loading || fields.loading) NessieSpinner(label = t("Loading…"))
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        NessieFormField(t("Title"), isRequired = true) {
            NessieTextField(title, { title = it }, t("Title"), enabled = !busy)
        }
        NessieTextArea(summary, { summary = it }, t("Summary"), minLines = 2, enabled = !busy)
        NessieSectionHeader(t("Destination"))
        NessieFormField(t("Project"), isRequired = true) {
            NessieSelect(t("Project"), pid, { project = it; board = ""; clearSelection() },
                availableProjects.map { NessieOption(it.id, it.directoryName) }, enabled = !busy)
        }
        NessieFormField(t("Board"), isRequired = true) {
            NessieSelect(t("None"), bid, { board = it; clearSelection() },
                availableBoards.map { NessieOption(it.id, it.directoryName) }, enabled = !busy && availableBoards.isNotEmpty())
        }
        if (!fields.value?.types.isNullOrEmpty()) NessieFormField(t("Type")) {
            NessieSelect(t("Type"), currentType, { type = it }, listOf(NessieOption("", t("None"))) +
                fields.value?.types.orEmpty().map { NessieOption(it.id, it.directoryName) }, enabled = !busy)
        }
        NessieFormField(t("Priority")) {
            NessieSelect(t("Priority"), priority, { priority = it },
                listOf("Low", "Medium", "High", "Urgent").map { NessieOption(it.lowercase(), t(it)) }, enabled = !busy)
        }
        NessieFormField(t("Assignee")) {
            NessieSelect(t("Unassigned"), owner, { owner = it }, choices.value?.owners.orEmpty(), enabled = !busy)
        }
        NessieSwitchRow(t("Deadline"), deadline, { if (!busy) deadline = it })
        if (deadline) NessieDateField(t("Due date"), Date(due), { if (!busy) due = it.time }, locale = t.locale)
        if (!fields.value?.labels.isNullOrEmpty()) NessieSection(title = t("Labels")) {
            fields.value?.labels.orEmpty().forEach { tag ->
                NessieChoiceRow(tag.directoryName, tag.id in currentLabels, {
                    if (!busy) labels = if (tag.id in labels) labels - tag.id else labels + tag.id
                })
            }
        }
        NessieTextArea(detail, { detail = it }, t("Description"), enabled = !busy)
        images.forEach { image ->
            NessieListRow(image.name, subtitle = t("Remove"), destructive = true,
                onClick = if (busy) null else ({
                    actions.submit("remove", failure) {
                        image.id?.let { session.exchange("/api/attachments/" + segment(it), "DELETE") }
                        images = images - image
                    }
                }))
        }
        NessieButton(t("Add image"), { picker.launch(arrayOf("image/*")) },
            icon = NessieIconName.Image, enabled = !busy && images.size < 10)
    }
}
