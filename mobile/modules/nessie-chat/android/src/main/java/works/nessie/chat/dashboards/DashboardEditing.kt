package works.nessie.chat

import android.util.Log
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

// Every change a person makes to a dashboard. Edits go as a delta against the revision on screen,
// so a change somebody else made in between is refused rather than overwritten.

/** An archived project's dashboards are read-only, as on the web. */
internal suspend fun DashboardPageModel.readProject() {
    val projectId = detail?.projectId ?: return
    try {
        val projects = session.page("/api/v1/tasks/projects").rows("data")
        val project = projects.firstOrNull { it.id == projectId }
        archived = project != null && !project.isNull("archivedAt") && project.text("archivedAt").isNotEmpty()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        Log.w("NessieDashboards", "The project was not read", error)
        say(session.dashboards("projects.dashboardDetail.loadError"))
    }
}

/** Runs one change and reads the dashboard again. False when the server did not take it. */
private suspend fun DashboardPageModel.change(fallback: String, request: suspend () -> Unit): Boolean {
    try {
        request()
        load()
        changed = emptySet()
        return true
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        Log.w("NessieDashboards", "A change was refused", error)
        val refusal = error as? PageFailure
        if (refusal?.detail?.text("code") == "DASHBOARD_REVISION_CONFLICT") {
            say(session.dashboards("common.autosave.conflict"))
            load()
        } else {
            // A 4xx answer says why it refused; anything else may or may not have been taken.
            val said = refusal?.takeIf { it.code.startsWith("HTTP_4") }?.detail?.text("message")
            say(said?.takeIf { it.isNotEmpty() } ?: fallback)
        }
        return false
    }
}

private suspend fun DashboardPageModel.apply(operation: JSONObject) {
    val revision = detail?.revision ?: throw DashboardFailure("No dashboard is open")
    val body = JSONObject().put("schemaVersion", 1).put("mutationId", UUID.randomUUID().toString())
        .put("baseRevision", revision).put("operations", JSONArray().put(operation))
    session.post("$path/deltas", body)
}

internal suspend fun DashboardPageModel.rename(title: String): Boolean =
    change(session.dashboards("rename.failed")) {
        apply(JSONObject().put("type", "set_metadata").put("title", title))
    }

internal suspend fun DashboardPageModel.addWidget(definition: JSONObject): Boolean =
    change(session.dashboards("couldNotAdd")) { session.post("$path/widgets", definition) }

internal suspend fun DashboardPageModel.updateWidget(widgetId: String, definition: JSONObject): Boolean =
    change(session.dashboards("common.autosave.failed")) {
        apply(JSONObject().put("type", "update_widget").put("widgetId", widgetId).put("definition", definition))
    }

internal suspend fun DashboardPageModel.removeWidget(widgetId: String): Boolean =
    change(session.dashboards("common.autosave.failed")) {
        apply(JSONObject().put("type", "remove_widget").put("widgetId", widgetId))
    }

internal suspend fun DashboardPageModel.delete(): Boolean = try {
    session.exchange(path, "DELETE")
    true
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    Log.w("NessieDashboards", "The dashboard was not deleted", error)
    say(session.dashboards("delete.failed"))
    false
}

/** Where the dashboard's shared conversation with Dashboard Designer is, made on first use. */
internal suspend fun DashboardPageModel.designerPath(replyId: String?): String? = try {
    val conversation = session.post("$path/conversation", JSONObject())
    val channelId = conversation.dashboardString("channelId") ?: throw DashboardFailure("channelId is missing")
    val threadId = conversation.dashboardString("threadId") ?: throw DashboardFailure("threadId is missing")
    val thread = "/channels/${segment(channelId)}/threads/${segment(threadId)}"
    if (replyId == null) thread else "$thread/replies/${segment(replyId)}"
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    Log.w("NessieDashboards", "The designer was not opened", error)
    say(session.dashboards("designer.error"))
    null
}
