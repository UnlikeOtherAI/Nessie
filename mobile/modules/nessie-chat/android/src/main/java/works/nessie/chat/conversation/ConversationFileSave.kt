package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

/** The key of a save the server has not answered, so that trying again cannot file the same file twice. */
private val saveKeys = mutableMapOf<String, String>()

/** "Save to Docs" for a file of a message: the space, then a folder in it, then where it went. */
@Composable
internal fun ConversationFileSave(session: PageSession, attachmentId: String) {
    var choosing by remember(attachmentId) { mutableStateOf(false) }
    var saved by remember(attachmentId) { mutableStateOf<String?>(null) }
    val path = saved
    if (path == null) {
        NessieButton(session.docs("attach.saveToDocs"), { choosing = true }, size = NessieButtonSize.Compact)
    } else {
        NessieNotice(session.docs("attach.savedToDocs"), tone = NessieTone.Success) {
            NessieLink(session.mail("attachments.openInDocs"), { session.open(path) },
                icon = NessieIconName.ArrowUpRight)
        }
    }
    if (choosing) SaveToDocsChoice(session, attachmentId, close = { choosing = false }) { saved = it }
}

@Composable
private fun SaveToDocsChoice(
    session: PageSession, attachmentId: String, close: () -> Unit, made: (String) -> Unit,
) {
    val actions = rememberActions()
    var space by remember { mutableStateOf("") }
    var folder by remember(space) { mutableStateOf("") }
    val spaces = readPage(attachmentId, actions.version) { DocsApi.destinations(session) }
    val found = spaces.value.orEmpty()
    LaunchedEffect(found) { if (found.size == 1) space = found.first().id }
    val folders = readPage(space, actions.version) {
        if (space.isEmpty()) emptyList() else DocsApi.pages(session, space).filter { it.kind == "folder" }
    }
    NessieSheet(
        session.docs("attach.chooseFolder"), isPresented = true,
        onClose = { if (actions.busy == null) close() },
        confirm = NessieSheetAction(
            session.docs("attach.saveHere"), enabled = space.isNotEmpty() && actions.busy == null,
            isLoading = actions.busy == "save",
        ) {
            val target = listOf(session.route.user, session.route.team, attachmentId, space, folder)
                .joinToString("|")
            val key = saveKeys.getOrPut(target) { UUID.randomUUID().toString() }
            val body = JSONObject().put("spaceId", space)
                .put("parentPageId", folder.ifEmpty { null } ?: JSONObject.NULL).put("key", key)
            actions.submit("save", session.docs("attach.saveFailed")) {
                val result = session.post("/api/attachments/${segment(attachmentId)}/save-to-docs", body)
                saveKeys.remove(target)
                made(result.text("path"))
                close()
            }
        },
    ) {
        actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
        when {
            spaces.failed -> NessieErrorState(session.docs("attach.foldersFailed"), onRetry = actions::refresh)
            spaces.value == null -> NessieSpinner(label = session.copy("Loading…"))
            found.isEmpty() -> NessiePageMargin {
                NessieNotice(session.docs("attach.noFolders"), tone = NessieTone.Warning)
            }
            else -> NessiePageMargin {
                NessieText(session.copy("files.copyAccess"), role = NessieTextRole.Footnote)
                NessieFormField(session.mail("attachments.selectSpace")) {
                    NessieSelect(
                        session.mail("attachments.selectSpace"), space, { space = it },
                        found.map { NessieOption(it.id, it.name) },
                    )
                }
                if (space.isNotEmpty()) {
                    if (folders.failed) {
                        NessieErrorState(session.docs("attach.foldersFailed"), onRetry = actions::refresh)
                    } else {
                        NessieFormField(session.mail("attachments.selectDestination")) {
                            NessieSelect(
                                session.mail("attachments.selectDestination"), folder, { folder = it },
                                listOf(NessieOption("", session.mail("documentPicker.spaceRoot"))) +
                                    folders.value.orEmpty().map { NessieOption(it.id, it.title) },
                            )
                        }
                    }
                }
            }
        }
    }
}
