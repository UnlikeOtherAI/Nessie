package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private val saveWords = MailBridgeWords(
    "attachments.saveToDocs", "CONFIRM_SHARED_SPACE_REQUIRED", "attachments.confirmSharedSpaceTitle",
    "attachments.confirmSharedSpaceBody", "attachments.confirmSharedSpaceAction", "attachments.saveToDocsFailed",
)

/** Saves one file of an email into Nessie Documents: its space, a folder there, and the name it gets. */
@Composable
internal fun MailSaveDocument(
    session: PageSession, source: MailBridgeSource, file: MailFile, close: () -> Unit, made: (MailMade) -> Unit,
) {
    var attempt by remember { mutableIntStateOf(0) }
    val spaces = readPage("mail-spaces", attempt) {
        DocsApi.destinations(session).map { NessieOption(it.id, it.name) }
    }
    var picked by remember { mutableStateOf<String?>(null) }
    // Nothing is chosen for the person while there is more than one place it could go.
    val space = picked?.takeIf { id -> spaces.value.orEmpty().any { it.value == id } }
        ?: spaces.value?.singleOrNull()?.value
    var folder by remember(space) { mutableStateOf("") }
    var title by remember { mutableStateOf(file.name.take(300)) }
    MailBridgeForm(session, saveWords, session.copy("Save"), space != null, close, made, send = { confirmed ->
        val fields = JSONObject().put("spaceId", space)
        if (title.isNotBlank()) fields.put("title", title.trim())
        if (folder.isNotEmpty()) fields.put("parentPageId", folder)
        if (confirmed) fields.put("confirmSharedSpace", true)
        val saved = source.post(
            "messages/" + segment(file.message) + "/attachments/" + file.index + "/save-to-docs", fields)
        MailMade(session.mail("attachments.savedToDocsTitle"), saved.text("title").ifEmpty { title.trim() },
            session.mail("attachments.openInDocs"),
            "/knowledge-base/spaces/" + segment(saved.text("spaceId").ifEmpty { space.orEmpty() }))
    }) {
        MailBridgeChoice(session, session.mail("attachments.selectSpace"), spaces, space, { picked = it },
            session.mail("documentPicker.loadError"), session.copy("No spaces you can write to.")) { attempt++ }
        if (space != null) MailSaveFolder(session, space, folder) { folder = it }
        NessiePageMargin {
            val label = session.mail("attachments.documentTitle")
            NessieFormField(label) { NessieTextField(title, { title = it }, label, maxLength = 300) }
        }
    }
}

@Composable
private fun MailSaveFolder(session: PageSession, space: String, folder: String, choose: (String) -> Unit) {
    var attempt by remember(space) { mutableIntStateOf(0) }
    val root = session.mail("documentPicker.spaceRoot")
    val folders = readPage("mail-folders" to space, attempt) {
        listOf(NessieOption("", root)) +
            DocsApi.pages(session, space).filter { it.isFolder }.map { NessieOption(it.id, it.title) }
    }
    MailBridgeChoice(session, session.mail("attachments.selectDestination"), folders, folder, choose,
        session.mail("documentPicker.loadError"), "") { attempt++ }
}
