package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import androidx.compose.ui.graphics.painter.Painter
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

private const val SUMMARY = "/api/v1/messaging/alerts/summary"

/** The assigned work and new knowledge waiting in each project, from the alerts summary. */
internal fun projAttention(summary: JSONObject): Map<String, Int> {
    val waiting = mutableMapOf<String, Int>()
    listOf("assignedWork", "knowledge").forEach { section ->
        val projects = summary.obj(section).obj("projects")
        projects.keys().forEach { id -> waiting[id] = (waiting[id] ?: 0) + projects.optInt(id) }
    }
    return waiting
}

/** The two halves of a project's badge, and the surface whose arrival clears each. */
internal enum class ProjectAttentionKind(val section: String, val kind: String) {
    AssignedWork("assignedWork", "task_assigned"),
    Knowledge("knowledge", "knowledge_published"),
}

/**
 * A board or a document on screen has been shown, so the project's badge for it goes. The server takes
 * the alerts that exist as it starts, so one raised meanwhile stays unread.
 */
internal suspend fun PageSession.projClearAttention(projectId: String, attention: ProjectAttentionKind) {
    try {
        val summary = get(SUMMARY)
        if (summary.obj(attention.section).obj("versions").text(projectId).isEmpty()) return
        val surface = JSONObject().put("kind", attention.kind).put("projectId", projectId)
        exchange("/api/v1/messaging/alerts/read", "POST", JSONObject().put("surface", surface))
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        // The badge stays; the next read of the surface asks again.
        Log.i("NessieProjects", "Project alerts were not marked read", error)
    }
}

/** A project's uploaded picture; null while it loads or when the project has none. */
@Composable
internal fun rememberProjectPicture(session: PageSession, project: JSONObject): Painter? {
    val attachment = project.text("avatarAttachmentId")
    val picture = key(attachment) {
        produceState("") {
            if (attachment.isEmpty()) return@produceState
            value = try {
                session.avatar("/api/attachments/${segment(attachment)}")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                Log.d("NessieProjects", "A project picture was not read", error)
                ""
            }
        }.value
    }
    return menuPicture(picture)
}
