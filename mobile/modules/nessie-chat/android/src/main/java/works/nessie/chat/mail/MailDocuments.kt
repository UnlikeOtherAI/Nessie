package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

internal data class ForwardedFile(val name: String, val reference: JSONObject, val bytes: Long = -1)

internal fun forwardedFiles(
    account: AndroidMailAccount, thread: String, message: JSONObject?, folder: String?, count: Int,
): List<ForwardedFile> {
    if (message == null || message.id.isEmpty() || thread.isEmpty()) return emptyList()
    return message.rows("attachments").take(count.coerceAtLeast(0)).mapIndexed { index, file ->
        val reference = JSONObject().put("source", account.source).put("accountId", account.id)
            .put("threadId", message.text("threadId").ifEmpty { thread }).put("messageId", message.id)
            .put("attachmentIndex", file.optInt("index", index))
        if (!folder.isNullOrEmpty()) reference.put("folder", folder)
        ForwardedFile(file.text("filename").ifEmpty { file.text("name") }, reference, file.optLong("sizeBytes", -1))
    }
}

private fun JSONObject.onlyOwner(user: String): Boolean {
    val members = optJSONArray("memberUserIds")
    return text("visibility") == "private" && text("userId") == user &&
        (0 until (members?.length() ?: 0)).all { members?.optString(it) == user } &&
        (optJSONArray("memberAgentIds")?.length() ?: 0) == 0
}

/** Only a stored file or a spreadsheet can travel as an attachment. */
internal fun JSONObject.travelsAsAttachment() = text("kind") == "file" || text("kind") == "spreadsheet"

/** What an email links to on the web: a document or a file. */
internal fun JSONObject.linksFromEmail() = text("kind") == "document" || text("kind") == "file"

/**
 * Picks something from Nessie Documents: for an email as a copy, or as a link where [links] says the mailbox can
 * share one. With a [selectLabel] there is one use for it, and it is picked at once.
 */
@Composable
internal fun MailDocuments(
    session: PageSession, close: () -> Unit, selectLabel: String? = null, links: Boolean = true,
    attached: Set<String> = emptySet(), include: (JSONObject) -> Boolean = { true },
    onPicked: (JSONObject, Boolean) -> Unit,
) {
    val t = session.copy
    var attempt by remember { mutableIntStateOf(0) }
    val spaces = readPage("mail-document-spaces", attempt) {
        everyRow(session, "/api/v1/knowledge/spaces", "includePersonal=true").filter { segment(it.id).isNotEmpty() }
    }
    val options = spaces.value.orEmpty()
    var selected by remember { mutableStateOf("") }
    val space = options.firstOrNull { it.id == selected } ?: options.firstOrNull { it.onlyOwner(session.route.user) }
        ?: options.firstOrNull()
    val id = space?.id.orEmpty()
    var typed by remember { mutableStateOf("") }
    val words = typed.trim()
    var chosen by remember(id, words) { mutableStateOf<JSONObject?>(null) }
    val pages = readPage(words to id, attempt) {
        val found = when {
            words.isNotEmpty() -> {
                delay(250)
                session.page("/api/v1/knowledge/search", JSONObject().put("query", words).put("limit", 40))
                    .rows("data").map { it.optJSONObject("page") ?: it }
            }
            id.isEmpty() -> emptyList()
            else -> DocsApi.pages(session, id).map { it.value }
        }
        found.filter { segment(it.id).isNotEmpty() && it.text("kind") != "folder" && !it.optBoolean("isFolder") }
            .map { JSONObject(it.toString()).put("spaceId", it.text("spaceId").ifEmpty { id }) }
            .filter { it.text("spaceId").isNotEmpty() }
    }
    fun pick(document: JSONObject, link: Boolean) {
        onPicked(document, link)
        close()
    }
    NessieSheet(selectLabel ?: session.mail("compose.attachFromDocuments"), true, close, size = NessieSheetSize.Large) {
        NessiePageMargin { NessieSearchField(typed, { typed = it }, placeholder = t("Search documents")) }
        if (selectLabel == null && links) {
            NessiePageMargin { MailLine(t("Live Document links require recipient access unless shared publicly.")) }
        }
        if (words.isEmpty() && options.isNotEmpty()) NessiePageMargin {
            NessieFormField(session.mail("attachments.selectSpace")) {
                NessieSelect(session.mail("documentPicker.chooseSpace"), id, { selected = it },
                    options.map { NessieOption(it.id, it.directoryName) })
            }
        }
        val rows = pages.value?.filter {
            include(it) && (selectLabel != null || it.travelsAsAttachment() || (links && it.linksFromEmail()))
        }
        val document = chosen
        when {
            spaces.failed || pages.failed -> NessieErrorState(session.mail("documentPicker.loadError"),
                layout = NessieStateLayout.Inline, onRetry = { attempt++ })
            document != null -> {
                val copies = document.travelsAsAttachment() && document.id !in attached
                NessieListRow(document.text("title").ifBlank { t("Untitled document") },
                    leading = NessieRowLeading.Icon(document.icon), onClick = { chosen = null })
                NessiePageMargin {
                    NessieButtonRow {
                        if (copies) NessieButton(t("Attach file copy"), { pick(document, false) },
                            icon = NessieIconName.Paperclip)
                        if (document.linksFromEmail()) NessieButton(t("Insert live Document link"),
                            { pick(document, true) }, icon = NessieIconName.Link)
                        NessieButton(t("Cancel"), { chosen = null }, variant = NessieButtonVariant.Plain)
                    }
                }
            }
            rows == null || spaces.value == null -> NessieSpinner(label = t("Loading…"))
            rows.isEmpty() -> NessieEmptyState(
                t(if (words.isEmpty()) "No documents in this space" else "No matching documents"),
                icon = NessieIconName.FileText)
            else -> NessieSection(style = NessieSectionStyle.Plain) {
                rows.forEach { row ->
                    val added = row.id in attached
                    NessieListRow(row.text("title").ifBlank { t("Untitled document") },
                        subtitle = if (added) session.mail("compose.documentAlreadyAttached") else null,
                        leading = NessieRowLeading.Icon(row.icon),
                        accessory = if (added) NessieRowAccessory.Check else null,
                        // With one thing that can be done there is nothing to ask.
                        onClick = when {
                            selectLabel != null -> ({ pick(row, true) })
                            row.travelsAsAttachment() && !added && links && row.linksFromEmail() -> ({ chosen = row })
                            links && row.linksFromEmail() -> ({ pick(row, true) })
                            added -> null
                            else -> ({ pick(row, false) })
                        })
                }
            }
        }
    }
}

private val JSONObject.icon
    get() = if (text("kind") == "spreadsheet") NessieIconName.FileSpreadsheet else NessieIconName.FileText
