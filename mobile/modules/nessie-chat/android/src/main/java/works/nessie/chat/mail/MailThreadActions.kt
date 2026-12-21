package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.util.UUID
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun MailEnvelope(session: PageSession, message: JSONObject) {
    val t = session.copy
    var open by remember(message.id) { mutableStateOf(false) }
    NessieDisclosure(t("Details"), open, { open = it }) {
        fun addresses(field: String) = message.optJSONArray(field)?.cardStrings().orEmpty()
            .filter(String::isNotBlank).joinToString(", ")
        val fields = listOf("From" to message.text("from"), "To" to addresses("to"), "Cc" to addresses("cc"),
            "Reply-To" to message.text("replyTo"), "Date" to t.date(message.text("arrivedAt").ifBlank {
                message.text("receivedAt")
            }))
        for ((label, value) in fields) if (value.isNotBlank()) {
            NessieText(t(label), role = NessieTextRole.CaptionStrong)
            NessieText(value, selectable = true)
        }
    }
}

private enum class MailAction(val title: String, val submit: String, val endpoint: String) {
    Ticket("Create Project Ticket", "Create", "create-ticket"),
    Finance("Send to Finance", "Send", "send-to-finance"),
    Channel("Share in Channel", "Share", "share-channel"),
    Agent("Ask Agent", "Send", ""),
}

internal data class FinanceFile(val message: String, val index: Int, val name: String, val bytes: Long)

internal fun financeFile(message: String, index: Int, file: JSONObject): FinanceFile? {
    val type = file.attachmentContentType().substringBefore(';').trim().lowercase()
    val size = file.optLong("sizeBytes", -1)
    val position = file.optInt("index", index)
    if (message.isBlank() || position < 0 || size !in 0L..5_242_880L ||
        type !in setOf("application/pdf", "image/jpeg", "image/jpg", "image/png")) return null
    return FinanceFile(message, position, file.text("filename").ifBlank { file.text("name") }, size)
}

private data class MailTargets(
    val options: List<JSONObject>, val assistant: String = "", val assistantRoom: String = "",
)

private suspend fun PageSession.mailTargets(action: MailAction): MailTargets = when (action) {
    MailAction.Ticket -> MailTargets(page("/api/v1/tasks/projects").rows("data"))
    MailAction.Channel -> MailTargets(page("/api/v1/messaging/channels").rows("data")
        .filter { it.text("systemChannelType") != "client_channel" })
    MailAction.Agent -> {
        val assistant = try { get("/api/v1/messaging/personal-assistant") }
            catch (cancelled: CancellationException) { throw cancelled }
            catch (_: PageFailure) { null }
        val own = assistant?.optJSONObject("agent")?.takeIf { it.id.isNotEmpty() }
        val roster = page("/api/v1/agents").rows("data")
        MailTargets((listOfNotNull(own) + roster).distinctBy { it.id }, own?.id.orEmpty(),
            assistant?.obj("channel")?.id.orEmpty())
    }
    MailAction.Finance -> MailTargets(emptyList())
}

private class AgentQuestion {
    private var target = ""
    private var room = ""
    private var request = ""
    private var messageId = ""

    suspend fun ask(session: PageSession, options: MailTargets, agent: JSONObject, message: String): String {
        if (agent.id != target) {
            target = agent.id
            room = ""
            request = ""
        }
        if (room.isEmpty()) {
            room = if (agent.id == options.assistant) {
                options.assistantRoom.ifEmpty {
                    session.post("/api/v1/messaging/personal-assistant/bootstrap", JSONObject()).obj("channel").id
                }
            } else agent.cardStrings("channelIds").firstOrNull { it.isNotBlank() }.orEmpty().ifEmpty {
                session.post("/api/v1/messaging/channels/conversations",
                    JSONObject().put("agentIds", JSONArray(listOf(agent.id))).put("userIds", JSONArray())).id
            }
        }
        require(segment(room).isNotEmpty() && segment(agent.id).isNotEmpty())
        if (message != request) {
            request = message
            messageId = UUID.randomUUID().toString()
        }
        val created = session.post("/api/v1/agents/" + segment(agent.id) + "/conversations",
            JSONObject().put("channelId", room).put("message", message).put("clientMessageId", messageId))
        val id = created.obj("conversation").id
        return "/channels/" + segment(room) + if (id.isNotEmpty()) "/threads/" + segment(id) else ""
    }
}

@Composable
internal fun MailThreadActions(
    session: PageSession, account: AndroidMailAccount, thread: String, folder: String?, subject: String,
    messages: List<JSONObject>, personal: Boolean, finance: MutableState<FinanceFile?>,
) {
    val t = session.copy
    val files = messages.flatMap { message ->
        message.rows("attachments").mapIndexedNotNull { index, file -> financeFile(message.id, index, file) }
    }
    val file = finance.value?.takeIf { it in files }
    LaunchedEffect(file, files) {
        if (file == null && finance.value !in files) finance.value = null
    }
    val base = account.endpoint + "/threads/" + segment(thread)
    val link = clientsQuery(account.path + "/threads/" + segment(thread), mapOf("folder" to folder))
    var expanded by remember(base, folder) { mutableStateOf(false) }
    var chosen by remember(base, folder) { mutableStateOf<MailAction?>(null) }
    var notice by remember(base, folder) { mutableStateOf("") }
    if (messages.isEmpty()) return
    NessieDisclosure(t("More"), expanded, { expanded = it }) {
        for (action in MailAction.entries) {
            if (action == MailAction.Finance) {
                files.forEach { item ->
                    NessieListRow(t(action.title), subtitle = item.name, accessory = NessieRowAccessory.Chevron,
                        onClick = { finance.value = item; expanded = false })
                }
            } else {
                NessieListRow(t(action.title), accessory = NessieRowAccessory.Chevron,
                    onClick = { chosen = action; expanded = false; notice = "" })
            }
        }
    }
    if (notice.isNotEmpty() && file == null) PageNote(notice)
    val action = if (file != null) MailAction.Finance else chosen ?: return
    fun close() {
        finance.value = null
        chosen = null
    }
    key(base, folder, action, file) {
        MailActionSheet(session, action, base, link, folder, subject, personal, file,
            messages.any { it.rows("attachments").isNotEmpty() }, ::close) { label, address ->
            close()
            notice = label
            if (address.isNotBlank()) session.open(address)
        }
    }
}

@Composable
private fun MailActionSheet(
    session: PageSession, action: MailAction, base: String, link: String, folder: String?, subject: String,
    personal: Boolean, file: FinanceFile?, hasFiles: Boolean, close: () -> Unit,
    done: (String, String) -> Unit,
) {
    val t = session.copy
    val actions = rememberActions()
    val read = readPageWithPolicy(action, actions.version, clearOnAccessLoss = true) { session.mailTargets(action) }
    val options = read.value?.options.orEmpty().filter { it.id.isNotBlank() }
    val assistant = read.value?.assistant.orEmpty()
    val question = remember { AgentQuestion() }
    var selected by remember { mutableStateOf("") }
    val target = options.firstOrNull { it.id == selected } ?: options.firstOrNull()?.takeIf {
        selected.isEmpty() && action != MailAction.Channel
    }
    var note by remember { mutableStateOf("") }
    var title by remember { mutableStateOf(subject.take(300)) }
    var amount by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var attach by remember { mutableStateOf(hasFiles) }
    var excerpt by remember { mutableStateOf(!personal) }
    var confirm by remember { mutableStateOf(false) }
    val busy = actions.busy != null
    val valid = !busy && !read.loading && !read.failed && (action == MailAction.Finance || target != null) &&
        (action != MailAction.Agent || note.isNotBlank())
    val disclosure = when (action) {
        MailAction.Ticket -> "Create shared project ticket?" to
            "This email comes from an Only you mailbox. Confirm before copying details into a shared project."
        MailAction.Finance -> "Send personal file to Finance?" to
            "This attachment is from an Only you mailbox. Confirm before sending it to team Finance."
        MailAction.Channel -> "Share excerpt from personal mailbox?" to
            "This excerpt is from an Only you mailbox. Confirm before posting it to a shared channel."
        MailAction.Agent -> "Share email context with team agent?" to
            "This email is in an Only you mailbox. Team agents may store conversation history in team channels."
    }
    val shared = when (action) {
        MailAction.Agent -> target?.id != assistant
        MailAction.Channel -> excerpt
        else -> true
    }
    HoldLaunchPush(session, true)
    fun submit(confirmed: Boolean) {
        if (!valid) return
        if (personal && shared && !confirmed) { confirm = true; return }
        val body = JSONObject()
        if (!folder.isNullOrEmpty()) body.put("folder", folder)
        val message = note.trim()
        val summary = title.trim()
        when (action) {
            MailAction.Ticket -> {
                body.put("projectId", target?.id).put("includeAttachments", attach)
                if (summary.isNotEmpty()) body.put("title", summary)
                if (message.isNotEmpty()) body.put("description", message)
                if (confirmed) body.put("confirmSharedProject", true)
            }
            MailAction.Finance -> {
                body.put("messageId", file?.message).put("attachmentIndex", file?.index)
                if (amount.isNotBlank()) body.put("amount", amount.trim())
                if (message.isNotEmpty()) body.put("note", message)
                if (confirmed) body.put("confirmSharedFinance", true)
            }
            MailAction.Channel -> {
                body.put("channelId", target?.id).put("includeExcerpt", excerpt)
                if (message.isNotEmpty()) body.put("note", message)
                if (confirmed) body.put("confirmSharedChannel", true)
            }
            MailAction.Agent -> Unit
        }
        actions.submit(action.name, t("Could not complete this action. Try again.")) send@{
            if (action == MailAction.Agent) {
                val context = if (subject.isBlank()) link else "$subject ($link)"
                val result = question.ask(session, checkNotNull(read.value), checkNotNull(target), "$message\n\n$context")
                done("", result)
            } else {
                val result = try { session.post("$base/${action.endpoint}", body) }
                catch (failure: PageFailure) {
                    if (!confirmed && failure.detail?.text("code") in setOf("CONFIRM_SHARED_CHANNEL_REQUIRED",
                            "CONFIRM_SHARED_PROJECT_REQUIRED", "CONFIRM_SHARED_FINANCE_REQUIRED")) {
                        confirm = true
                        return@send
                    }
                    throw failure
                }
                when (action) {
                    MailAction.Ticket -> done(t("Created ticket %@.", result.text("title").ifBlank { summary }), "")
                    MailAction.Finance -> done(t("Sent attachment to Finance."), result.text("path"))
                    else -> done(t("Shared email in channel."), result.text("path"))
                }
            }
        }
    }
    NessieSheet(t(action.title), true, { if (!busy) close() }, size = NessieSheetSize.Large,
        confirm = NessieSheetAction(t(action.submit), enabled = valid, isLoading = busy) { submit(false) }) {
        if (read.loading) NessieSpinner(label = t("Loading…"))
        if (read.failed) NessieErrorState(t("Could not complete this action. Try again."), onRetry = actions::refresh)
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (action == MailAction.Channel) {
            NessieSearchField(query, { query = it }, placeholder = t("Search channels"))
            val matches = options.filter { it.directoryName.contains(query.trim(), ignoreCase = true) }
            for (row in matches) NessieChoiceRow(row.directoryName, target?.id == row.id,
                { if (!busy) selected = row.id })
            NessieSwitchRow(t("Include email excerpt"), excerpt, { if (!busy) excerpt = it })
            if (!excerpt) PageNote(t("Without an excerpt, only a doorway link gated by mailbox access is posted."))
        } else if (action == MailAction.Agent || action == MailAction.Ticket) {
            val label = t(if (action == MailAction.Agent) "Agent" else "Project")
            NessieFormField(label) {
                NessieSelect(label, target?.id, { selected = it }, options.map {
                    NessieOption(it.id, if (it.id == assistant) t("Personal Assistant") else it.directoryName)
                }, enabled = !busy)
            }
            if (action == MailAction.Agent) {
                NessieChipStrip {
                    for (starter in listOf("Summarize thread", "Draft a reply", "Create ticket", "Save attachments to Docs")) {
                        NessieChip(t(starter), onClick = { if (!busy) note = t(starter) })
                    }
                }
            } else {
                if (!read.loading && options.isEmpty()) PageNote(t("No projects available"))
                NessieFormField(t("Title")) { NessieTextField(title, { title = it }, t("Title"), enabled = !busy, maxLength = 300) }
                if (hasFiles) NessieSwitchRow(t("Include attachments"), attach, { if (!busy) attach = it })
            }
        } else if (file != null) {
            val size = attachmentSize(LocalContext.current, t, file.bytes)
            NessieValueRow(t("Attachment"), file.name + " · " + size)
            val label = t("Amount (optional)")
            NessieFormField(label) { NessieTextField(amount, { amount = it }, label, enabled = !busy, maxLength = 40) }
        }
        val (name, limit) = when (action) {
            MailAction.Ticket -> "Notes (optional)" to 20_000
            MailAction.Finance -> "Label or note (optional)" to 1_000
            MailAction.Channel -> "Add a note (optional)" to 2_000
            MailAction.Agent -> "Ask about this email thread" to 20_000
        }
        NessieFormField(t(name)) { NessieTextArea(note, { if (it.length <= limit) note = it }, t(name), enabled = !busy) }
        if (personal && shared) PageNote(t(disclosure.second))
    }
    NessieConfirm(confirm, t(disclosure.first), t(action.submit), t("Cancel"),
        { confirm = false; submit(true) }, { confirm = false }, message = t(disclosure.second), destructive = false)
}
