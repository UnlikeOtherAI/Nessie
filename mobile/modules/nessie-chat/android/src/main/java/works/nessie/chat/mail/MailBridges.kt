package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

private fun bridgeWords(
    title: String, failure: String, code: String, body: String, refusals: Map<String, String> = emptyMap(),
) = MailBridgeWords(title, code, "bridges.confirmSharedTitle", body, "bridges.confirmSharedAction", failure, refusals)

private val ticketWords = bridgeWords(
    "bridges.createTicket", "bridges.createTicketFailed", "CONFIRM_SHARED_PROJECT_REQUIRED",
    "bridges.confirmSharedProjectBody",
    mapOf("PROJECT_NOT_FOUND" to "bridges.noWritableProjects", "ATTACHMENTS_TOO_LARGE" to "filesTooLarge"),
)
private val financeWords = bridgeWords(
    "bridges.sendToFinance", "bridges.sendToFinanceFailed", "CONFIRM_SHARED_FINANCE_REQUIRED",
    "bridges.confirmSharedFinanceBody",
    mapOf(
        "FINANCE_AMOUNT_REQUIRED" to "bridges.financeAmountRequired",
        "FINANCE_ATTACHMENT_TOO_LARGE" to "bridges.financeFileTooLarge",
        "FINANCE_UNSUPPORTED_ATTACHMENT" to "bridges.financeUnsupportedType",
    ),
)
private val shareWords = bridgeWords(
    "bridges.shareInChannel", "bridges.shareInChannelFailed", "CONFIRM_SHARED_CHANNEL_REQUIRED",
    "bridges.confirmSharedChannelBody",
)

/** Makes a project ticket from the conversation. Only projects the person may write to are offered. */
@Composable
internal fun MailTicketSheet(
    session: PageSession, source: MailBridgeSource, subject: String, snippet: String, hasFiles: Boolean,
    close: () -> Unit, made: (MailMade) -> Unit,
) {
    var attempt by remember { mutableIntStateOf(0) }
    val projects = readPage("mail-projects", attempt) {
        session.page("/api/v1/tasks/projects").rows("data")
            .filter { it.id.isNotEmpty() && it.text("archivedAt").isEmpty() && it.optBoolean("viewerCanWrite", true) }
            .map { NessieOption(it.id, it.directoryName) }
    }
    var picked by remember { mutableStateOf<String?>(null) }
    val project = projects.chosen(picked)
    var title by remember { mutableStateOf(subject.take(300)) }
    var description by remember { mutableStateOf(snippet) }
    var attach by remember { mutableStateOf(hasFiles) }
    MailBridgeForm(session, ticketWords, session.copy("Create"), project != null && title.isNotBlank(), close, made,
        send = { confirmed ->
            val fields = JSONObject().put("projectId", project).put("title", title.trim())
                .put("includeAttachments", hasFiles && attach)
            if (description.isNotBlank()) fields.put("description", description.trim())
            if (confirmed) fields.put("confirmSharedProject", true)
            val ticket = source.post("create-ticket", fields)
            MailMade(session.mail("bridges.ticketCreatedTitle"), ticket.text("title"),
                session.mail("bridges.openProject"),
                "/projects/" + segment(ticket.text("projectId").ifEmpty { project.orEmpty() }))
        }) {
        MailBridgeChoice(session, session.mail("bridges.selectProject"), projects, project, { picked = it },
            session.mail("bridges.projectsError"), session.mail("bridges.noWritableProjects")) { attempt++ }
        NessiePageMargin {
            val label = session.mail("bridges.ticketTitle")
            NessieFormField(label, isRequired = true) { NessieTextField(title, { title = it }, label, maxLength = 300) }
        }
        NessiePageMargin {
            val label = session.mail("bridges.ticketDescription")
            NessieFormField(label) { NessieTextArea(description, { description = it.take(20_000) }, label) }
        }
        if (hasFiles) NessieSwitchRow(session.mail("bridges.includeAttachments"), attach, { attach = it })
    }
}

/** Sends one PDF or picture of a message to Finance. */
@Composable
internal fun MailFinanceSheet(
    session: PageSession, source: MailBridgeSource, files: List<MailFile>, first: MailFile,
    close: () -> Unit, made: (MailMade) -> Unit,
) {
    val context = LocalContext.current
    var file by remember { mutableStateOf(first) }
    var amount by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    MailBridgeForm(session, financeWords, session.copy("Send"), amount.isNotBlank(), close, made, send = { confirmed ->
        val fields = JSONObject().put("messageId", file.message).put("attachmentIndex", file.index)
            .put("amount", amount.trim().replace(',', '.'))
        if (note.isNotBlank()) fields.put("note", note.trim())
        if (confirmed) fields.put("confirmSharedFinance", true)
        val receipt = source.post("send-to-finance", fields)
        MailMade(session.mail("bridges.sentToFinanceTitle"), file.name, session.mail("bridges.openFinance"),
            receipt.text("path"))
    }) {
        NessiePageMargin {
            val label = session.mail("bridges.selectAttachment")
            NessieFormField(label) {
                NessieSelect(label, file, { file = it }, files.map {
                    NessieOption(it, it.name,
                        if (it.bytes < 0) null else attachmentSize(context, session.copy, it.bytes))
                })
            }
        }
        NessiePageMargin {
            NessieFormField(session.mail("bridges.amount"), isRequired = true) {
                NessieTextField(amount, { amount = it }, session.mail("bridges.amountPlaceholder"), maxLength = 40,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal))
            }
        }
        MailNoteField(session, note, 1_000) { note = it }
    }
}

/** Posts the email to a channel the person may write in. */
@Composable
internal fun MailShareSheet(
    session: PageSession, source: MailBridgeSource, subject: String, close: () -> Unit, made: (MailMade) -> Unit,
) {
    var attempt by remember { mutableIntStateOf(0) }
    val channels = readPage("mail-channels", attempt) {
        session.page("/api/v1/messaging/channels").rows("data").filter {
            it.id.isNotEmpty() && it.optBoolean("viewerCanPost", true) &&
                it.text("systemChannelType") != "client_channel"
        }.map { NessieOption(it.id, (if (it.text("type") == "dm") "" else "#") + it.directoryName) }
    }
    var picked by remember { mutableStateOf<String?>(null) }
    val channel = channels.chosen(picked)
    var note by remember { mutableStateOf("") }
    var excerpt by remember { mutableStateOf(true) }
    MailBridgeForm(session, shareWords, session.copy("Share"), channel != null, close, made, send = { confirmed ->
        val fields = JSONObject().put("channelId", channel).put("includeExcerpt", excerpt)
        if (note.isNotBlank()) fields.put("note", note.trim())
        if (confirmed) fields.put("confirmSharedChannel", true)
        val post = source.post("share-channel", fields)
        MailMade(session.mail("bridges.sharedInChannelTitle"), subject, session.mail("bridges.openChannel"),
            post.text("path"))
    }) {
        MailBridgeChoice(session, session.mail("bridges.selectChannel"), channels, channel, { picked = it },
            session.mail("bridges.channelsError"), session.copy("There are no channels yet.")) { attempt++ }
        MailNoteField(session, note, 2_000) { note = it }
        NessieSwitchRow(session.mail("bridges.includeExcerpt"), excerpt, { excerpt = it })
    }
}

@Composable
private fun MailNoteField(session: PageSession, note: String, limit: Int, write: (String) -> Unit) {
    NessiePageMargin {
        NessieFormField(session.mail("bridges.note")) {
            NessieTextArea(note, { write(it.take(limit)) }, session.mail("bridges.notePlaceholder"))
        }
    }
}
