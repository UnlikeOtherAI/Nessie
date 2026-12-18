package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

internal data class MailFileSource(val path: String, val name: String, val folder: String?, val personal: Boolean)
internal data class ForwardedFile(val name: String, val reference: JSONObject)

internal fun forwardedFiles(
    account: AndroidMailAccount, thread: String, message: JSONObject?, folder: String?, count: Int,
): List<ForwardedFile> {
    if (message == null || message.id.isEmpty() || thread.isEmpty()) return emptyList()
    return message.rows("attachments").take(count.coerceAtLeast(0)).mapIndexed { index, file ->
        val reference = JSONObject().put("source", account.source).put("accountId", account.id)
            .put("threadId", thread).put("messageId", message.id).put("attachmentIndex", index)
        if (!folder.isNullOrEmpty()) reference.put("folder", folder)
        ForwardedFile(file.text("filename").ifEmpty { file.text("name") }, reference)
    }
}

private fun JSONObject.onlyOwner(user: String): Boolean {
    val members = optJSONArray("memberUserIds")
    return text("visibility") == "private" && text("userId") == user &&
        (0 until (members?.length() ?: 0)).all { members?.optString(it) == user } &&
        (optJSONArray("memberAgentIds")?.length() ?: 0) == 0
}

@Composable
internal fun MailDocuments(
    session: PageSession, close: () -> Unit, file: MailFileSource? = null,
    selectLabel: String? = null, include: (JSONObject) -> Boolean = { true },
    onSaved: (String) -> Unit = {}, onPicked: (JSONObject, Boolean) -> Unit = { _, _ -> },
) {
    val t = session.copy
    val actions = rememberActions()
    val available = actions.busy == null
    val spaces = readPage(session.route.owner, actions.version) {
        session.page("/api/v1/knowledge/spaces?includePersonal=true").rows("data")
    }
    val options = spaces.value.orEmpty().filter { segment(it.id).isNotEmpty() }
    var selected by remember { mutableStateOf("") }
    val space = options.firstOrNull { it.id == selected } ?: options.firstOrNull { it.onlyOwner(session.route.user) }
        ?: options.firstOrNull()
    val id = space?.id.orEmpty()
    var parent by remember(id) { mutableStateOf("") }
    var title by remember { mutableStateOf(file?.name.orEmpty()) }
    var query by remember { mutableStateOf("") }
    var chosen by remember(id, query) { mutableStateOf<JSONObject?>(null) }
    var confirm by remember(id) { mutableStateOf(false) }
    val shared = file?.personal == true && space != null && !space.onlyOwner(session.route.user)
    val pages = readPage(query to id, actions.version) {
        if (id.isEmpty()) emptyList()
        else if (query.trim().isEmpty()) session.page("/api/v1/knowledge/spaces/${segment(id)}/page-summaries").rows("data")
        else {
            delay(250)
            session.page("/api/v1/knowledge/search", JSONObject().put("query", query.trim()).put("limit", 40))
                .rows("data").map { it.optJSONObject("page") ?: it }.filter { it.text("spaceId").isNotEmpty() }
        }
    }

    fun save(confirmed: Boolean) {
        if (file == null || id.isBlank()) return
        if (shared && !confirmed) { confirm = true; return }
        val body = JSONObject().put("spaceId", id)
        if (parent.isNotBlank()) body.put("parentPageId", parent)
        if (title.isNotBlank()) body.put("title", title.trim().take(300))
        if (!file.folder.isNullOrEmpty()) body.put("folder", file.folder)
        if (confirmed) body.put("confirmSharedSpace", true)
        actions.submit("save", t("Could not complete this action. Try again.")) {
            val result = try { session.post(file.path + "/save-to-docs", body) }
            catch (error: PageFailure) {
                if (error.code != "HTTP_409" || error.detail?.text("code") != "CONFIRM_SHARED_SPACE_REQUIRED") throw error
                confirm = true
                return@submit
            }
            onSaved(result.text("title").ifEmpty { title })
            close()
        }
    }

    NessieSheet(selectLabel ?: t(if (file == null) "Attach from Nessie Documents" else "Save to Nessie Documents"), true,
        { if (available) close() }) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (file != null) {
            NessieFormField(t("Document title")) {
                NessieTextField(title, { title = it }, file.name, maxLength = 300, enabled = available)
            }
        } else NessieSearchField(query, { query = it }, placeholder = t("Search documents"))
        if (spaces.failed || pages.failed) {
            NessieErrorState(t("Could not complete this action. Try again."), onRetry = actions::refresh)
        } else if (spaces.loading) NessieSpinner(label = t("Loading…"))
        else if (space == null) NessieEmptyState(t("No document spaces available"))
        else {
            if (query.isBlank()) NessieSelect(t("Space"), id, { if (available) selected = it },
                options.map { NessieOption(it.id, it.text("name")) })
            val rows = pages.value.orEmpty().filter { segment(it.id).isNotBlank() && include(it) }
            if (pages.loading) NessieSpinner(label = t("Loading…"))
            else if (file != null) {
                NessieSelect(t("Parent folder"), parent, { if (available) parent = it },
                    listOf(NessieOption("", t("Top level"))) + rows.filter { it.text("kind") != "file" }
                        .map { NessieOption(it.id, it.text("title").ifBlank { t("Untitled document") }) })
                if (shared) PageNote(t("This attachment comes from an Only you mailbox. Saving it to a shared space lets its members read it."))
                PageButton(t("Save"), available) { save(false) }
            } else if (chosen != null) {
                val page = requireNotNull(chosen)
                NessieListRow(page.text("title").ifBlank { t("Untitled document") }, onClick = { chosen = null })
                if (selectLabel != null) PageButton(selectLabel) { onPicked(page, true); close() }
                else {
                    PageButton(t("Attach file copy")) { onPicked(page, false); close() }
                    PageButton(t("Insert live Document link")) { onPicked(page, true); close() }
                    PageNote(t("Live Document links require recipient access unless shared publicly."))
                }
                PageButton(t("Cancel")) { chosen = null }
            } else {
                if (rows.isEmpty()) NessieEmptyState(t("No documents in this space"))
                rows.forEach { page ->
                    NessieListRow(page.text("title").ifBlank { t("Untitled document") },
                        onClick = { chosen = JSONObject(page.toString()).put("spaceId", page.text("spaceId").ifEmpty { id }) })
                }
            }
        }
    }
    NessieConfirm(confirm, t("Save to shared team space?"), t("Save to shared space"), t("Cancel"),
        { confirm = false; save(true) }, { confirm = false },
        message = t("This attachment is from an Only you mailbox. Confirm before copying it into a shared space."),
        destructive = false)
}

@Composable
internal fun MailRecipientField(session: PageSession, label: String, value: String, enabled: Boolean, change: (String) -> Unit) {
    val t = session.copy
    val input = value.substringAfterLast(',').substringAfterLast(';').trim()
    var editing by remember { mutableStateOf(false) }
    NessiePageMargin {
        NessieFormField(t(label)) {
            NessieTextField(value, { editing = true; change(it) }, t("Add recipient"), enabled = enabled)
        }
    }
    if (!editing || !enabled || input.length < 2 || input.length > 200) return
    val suggestions = readPage(input, 0) {
        delay(250)
        val path = clientsQuery("/api/v1/comms/contacts/search", mapOf("teamId" to session.route.team, "q" to input))
        session.get(path).rows("contacts").filter { it.text("email").contains('@') }
    }
    for (contact in suggestions.value.orEmpty().distinctBy { it.text("email").lowercase() }.take(5)) {
        val email = contact.text("email")
        NessieListRow(contact.text("label").ifBlank { email }, subtitle = email, onClick = {
            editing = false
            val prefix = value.take(value.lastIndexOfAny(charArrayOf(';', ',')) + 1)
            change((if (prefix.isBlank()) "" else "$prefix ") + email + ", ")
        })
    }
}
