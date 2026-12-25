package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.io.File
import works.nessie.ui.*

/** Deleting an agent, in a sheet that first offers its documents as one ZIP. */
@Composable
internal fun AdminAgentRemoval(
    session: AdminSession, agent: AdminAgentRecord?, onClose: () -> Unit, onDeleted: () -> Unit,
) {
    val actions = rememberAdminAgentActions(session)
    val context = LocalContext.current
    var saved by remember(agent?.id) { mutableStateOf(false) }
    val downloading = actions.busy == "backup"
    val refused = session.adminText("agents.list.downloadDocumentsFailed")
    NessieSheet(
        session.adminText("agents.list.deleteTitleNamed", "name" to agent?.name.orEmpty()),
        isPresented = agent != null,
        onClose = { if (actions.busy == null) onClose() },
    ) {
        if (agent != null) {
            AdminAgentNote(
                session.adminText("agents.list.deleteWarning", "name" to agent.name), tone = NessieTone.Warning,
            )
            AdminAgentProblem(actions)
            AdminAgentButton(
                when {
                    downloading -> session.adminText("agents.list.preparingZip")
                    saved -> session.adminText("agents.list.downloadAgain")
                    actions.failed == "backup" -> session.adminText("agents.list.retryDocumentsZip")
                    else -> session.adminText("agents.list.downloadDocumentsZip")
                },
                icon = NessieIconName.Download, busy = downloading, enabled = actions.busy == null,
            ) {
                actions.run("backup", refused) {
                    val prepared = backup(session, agent, refused, context.cacheDir)
                    context.shareTableFile(prepared.file, prepared.mime)
                    saved = true
                }
            }
            if (saved) AdminAgentNote(session.adminText("agents.list.zipStarted"))
            AdminAgentButton(
                session.adminText("agents.list.deleteAgent"), variant = NessieButtonVariant.Primary,
                destructive = true, busy = actions.busy == "delete", enabled = actions.busy == null,
            ) {
                actions.run("delete", session.adminText("agents.list.deleteFailed")) {
                    session.delete(AdminAgentPath.agent(agent.id) + "?deleteDocuments=true")
                    onDeleted()
                }
            }
        }
    }
}

private suspend fun backup(
    session: AdminSession, agent: AdminAgentRecord, refused: String, folder: File,
): DocsDownload.Prepared {
    val spaces = session.envelope(AdminAgentPath.agent(agent.id, "/deletion-documents")).rows("data")
    val pages = mutableListOf<DocsPage>()
    for (space in spaces.filter { it.id.isNotEmpty() }) {
        val found = DocsApi.pages(session.page, space.id)
        // A list shorter than the server counted would leave files behind unnoticed.
        if (found.size < space.agentWhole("pageCount")) error(refused)
        pages += found.filter { it.parentId.isEmpty() }
    }
    return DocsDownload.prepare(session.page, pages, folder)
}
