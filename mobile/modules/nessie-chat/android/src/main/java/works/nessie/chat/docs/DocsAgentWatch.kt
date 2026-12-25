package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException

/**
 * Whether this person may have an agent told of changes in a space: the server says who may set that up, and only a
 * space a public project channel may watch is offered, as on the web.
 */
@Composable
internal fun rememberMayTellAgents(session: PageSession, spaceId: String): Boolean {
    var allowed by remember(spaceId) { mutableStateOf(false) }
    LaunchedEffect(spaceId) {
        if (spaceId.isEmpty()) return@LaunchedEffect
        val path = "/api/v1/knowledge/spaces/${segment(spaceId)}"
        allowed = try {
            session.get("$path/document-triggers").optBoolean("viewerCanCreateTriggers") &&
                session.get(path).let { space ->
                    space.text("sensitivityTier") != "restricted" && space.text("ownerAgentId").isEmpty() &&
                        space.text("privateToAgentId").isEmpty() &&
                        space.text("visibility") in setOf("project", "organization")
                }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            // A folder shared on its own lives in a space its reader may not ask about; nothing is offered there.
            Log.w("Docs", "agent watch could not be read", error)
            false
        }
    }
    return allowed
}

/** Where the Triggers editor opens with this folder or page chosen. */
internal fun tellAgentAddress(page: DocsPage) =
    "/admin/automations?tab=triggers&documentSpace=${segment(page.spaceId)}&documentPage=${segment(page.id)}"
