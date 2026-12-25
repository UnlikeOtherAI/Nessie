package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import works.nessie.ui.*

private data class DeleteBlock(val sentence: String, val doorway: String? = null, val path: String = "")

/**
 * Settings › General's last section, as the web words it: what deleting does, and, when the server
 * refuses, every reason at once with the place that fixes it.
 */
@Composable
internal fun ProjectDeleteSection(session: PageSession, projectId: String, name: String) {
    val actions = rememberActions()
    var confirming by remember { mutableStateOf(false) }
    var blocks by remember(projectId) { mutableStateOf(emptyList<DeleteBlock>()) }

    if (blocks.isNotEmpty()) {
        NessiePageMargin {
            NessieNotice(
                blocks.joinToString("\n") { it.sentence },
                title = session.proj("projectSettings.delete.blocked"), tone = NessieTone.Danger,
            )
        }
    }
    NessieSection(
        title = session.proj("projectSettings.delete.title"),
        footer = session.proj("projectSettings.delete.description"),
    ) {
        blocks.forEach { block ->
            block.doorway?.let {
                NessieListRow(it, accessory = NessieRowAccessory.Chevron, onClick = { session.open(block.path) })
            }
        }
        NessieListRow(
            session.proj("projectSettings.delete.action"),
            leading = NessieRowLeading.Icon(NessieIconName.Trash, NessieTone.Danger),
            destructive = true,
            onClick = { if (actions.busy == null) confirming = true },
        )
    }
    NessieConfirm(
        isPresented = confirming,
        title = session.proj("projectSettings.delete.confirmTitle", "name" to name),
        message = session.proj("projectSettings.delete.confirmBody"),
        confirmTitle = session.proj("common.delete"),
        cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            confirming = false
            blocks = emptyList()
            actions.submitRecovering("delete-project", { error ->
                Log.i("NessieProjects", "A project was not deleted", error)
                blocks = session.deleteReasons(projectId, error as? PageFailure)
                session.proj("projectSettings.delete.blocked")
            }) {
                session.exchange("/api/v1/tasks/projects/${segment(projectId)}", "DELETE")
                session.open("/projects")
            }
        },
        onDismiss = { confirming = false },
    )
}

/** One line per blocking family; a refusal without that list is still said, in one line. */
private fun PageSession.deleteReasons(projectId: String, failure: PageFailure?): List<DeleteBlock> {
    val named = failure?.detail?.optJSONObject("details")?.rows("blocks").orEmpty()
    if (named.isNotEmpty()) return named.map { deleteBlock(projectId, it.text("code")) }.distinct()
    val key = if (failure?.detail?.optString("code") == "PROJECT_NOT_EMPTY") "notEmpty" else "failed"
    return listOf(DeleteBlock(proj("projectSettings.delete.$key")))
}

private fun PageSession.deleteBlock(projectId: String, code: String): DeleteBlock = when (code) {
    "PROJECT_HAS_KNOWLEDGE" -> DeleteBlock(
        proj("projectSettings.delete.hasDocuments"),
        proj("projectSettings.delete.openDocuments"), projPath(projectId, "docs"),
    )
    "PROJECT_HAS_EXECUTORS" -> DeleteBlock(
        proj("projectSettings.delete.hasComputers"),
        proj("projectSettings.delete.openComputers"), "/admin/computers",
    )
    "PROJECT_HAS_EXTERNAL_TEAMS" -> DeleteBlock(proj("projectSettings.delete.mirrorsTeam"))
    else -> DeleteBlock(proj("projectSettings.delete.genericBlock"))
}
