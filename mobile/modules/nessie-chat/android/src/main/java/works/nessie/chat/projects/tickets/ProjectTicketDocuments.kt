package works.nessie.chat

import androidx.compose.runtime.Composable

/** The ticket's documents and the links to them, drawn by the Documents stream's section. */
@Composable
internal fun ProjectTicketDocuments(session: PageSession, projectId: String, taskId: String, canEdit: Boolean) {
    // A ticket outside every project has nowhere to keep documents.
    if (projectId.isNotEmpty() && taskId.isNotEmpty()) DocumentsOnTicket(session, taskId, canEdit)
}
