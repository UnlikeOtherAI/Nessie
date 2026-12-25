package works.nessie.chat

import android.text.format.DateUtils
import android.util.Log
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*
import java.time.Instant
import java.time.format.DateTimeParseException

/**
 * What the web's board menu holds beyond filters and settings: the connected boards' freshness and
 * sync, archiving finished work, the project's people and a new board.
 */
internal class ProjectBoardMenu(
    private val session: PageSession,
    private val actions: PageActions,
    private val projectId: String,
    private val boardId: String,
    private val canAdminister: Boolean,
    private val failed: (String) -> Unit,
) {
    fun items(memberCount: Int, columns: List<JSONObject>, sources: List<JSONObject>): List<NessieMenuItem> {
        val items = sources.map { syncItem(it, sources.size == 1) }.toMutableList()
        val idle = actions.busy == null
        if (canAdminister && columns.any { it.text("category") == "done" }) {
            items += NessieMenuItem(session.proj("board.archiveAllDone"), NessieIconName.Archive, enabled = idle) {
                archiveDone(null)
            }
            items += NessieMenuItem(
                session.proj("board.archiveOlderThanWeek"), NessieIconName.Clock, enabled = idle,
            ) { archiveDone(7) }
        }
        items += NessieMenuItem(
            session.proj("boardView.members", "count" to memberCount), NessieIconName.Users,
        ) { session.open("${projPath(projectId, "settings")}?section=people") }
        if (canAdminister) {
            items += NessieMenuItem(session.proj("boardView.newBoard"), NessieIconName.Plus) {
                session.open("${projPath(projectId, "settings")}?section=boards&create=board")
            }
        }
        return items
    }

    /** One connected board: how fresh it is, and Sync, or the page that repairs it. */
    private fun syncItem(source: JSONObject, only: Boolean): NessieMenuItem {
        val name = source.text("name")
        val health = source.text("healthState")
        val syncing = projectSourceSyncing(source)
        val action = when {
            syncing -> session.proj("boardView.syncing")
            only -> session.proj("boardView.sync")
            else -> session.proj("boardView.syncNamed", "name" to name)
        }
        val fresh = if (health == "active") freshness(source.text("lastSyncCompletedAt"))
        else session.proj("sourceHealth.remedy.$health")
        return NessieMenuItem(
            if (canAdminister) "$action · $fresh" else "$name · $fresh", NessieIconName.Refresh,
            enabled = canAdminister && !syncing && actions.busy == null, id = "source-${source.id}",
        ) {
            if (health == "active") sync(source)
            else session.open(
                "${projBoardSettingsPath(projectId, boardId)}?tab=sources&source=${segment(source.id)}",
            )
        }
    }

    private fun freshness(raw: String): String {
        val time = try {
            Instant.parse(raw).toEpochMilli()
        } catch (never: DateTimeParseException) {
            Log.d("NessieProjects", "A source was not synced yet", never)
            return session.proj("sourceHealth.notSynced")
        }
        return session.proj("sourceHealth.syncedRelative", "time" to DateUtils.getRelativeTimeSpanString(time))
    }

    private fun sync(source: JSONObject) {
        val owner = source.text("projectId").ifEmpty { projectId }
        change(session.proj("boardView.syncFailedNamed", "name" to source.text("name"))) {
            session.exchange(
                "/api/v1/tasks/projects/${segment(owner)}/sources/${segment(source.id)}/sync", "POST", JSONObject(),
            )
        }
    }

    private fun archiveDone(olderThanDays: Int?) = change(session.proj("board.archiveCompleted")) {
        session.exchange(
            "/api/v1/tasks/archive-done", "POST",
            JSONObject().put("projectId", projectId).put("boardId", boardId)
                .put("olderThanDays", olderThanDays ?: JSONObject.NULL),
        )
    }

    private fun change(failure: String, work: suspend () -> Unit) {
        actions.submitRecovering("board-menu", { error ->
            Log.i("NessieProjects", "A board menu change failed", error)
            failed(failure)
            failure
        }) {
            work()
            actions.refresh()
        }
    }
}

/** The board's connected sources. Unread, the menu has no sync rows; the board itself still shows. */
internal suspend fun PageSession.projBoardSources(projectId: String, boardId: String): List<JSONObject> = try {
    projRows("/api/v1/tasks/projects/${segment(projectId)}/sources?boardId=${segment(boardId)}")
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    Log.i("NessieProjects", "Board sources were not read", error)
    emptyList()
}
