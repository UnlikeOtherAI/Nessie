package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The overview's way to a project's channels and people, each with how many there are (web
 * `projectNavigationTiles`). A read that failed leaves the row without a number.
 */
@Composable
internal fun ProjectDoorwayRows(session: PageSession, projectId: String, version: Int) {
    suspend fun rows(path: String): List<JSONObject>? = try {
        session.projRows(path)
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (error: Exception) {
        Log.i("NessieProjects", "A project doorway count was not read", error)
        null
    }
    val members = readPage("project-members:$projectId", version) {
        rows("/api/v1/tasks/projects/${segment(projectId)}/members")
    }.value
    // Unread rooms first, as the web opens the one a person most likely means.
    val channels = readPage("project-channels:$projectId", version) {
        rows("/api/v1/messaging/channels")?.filter {
            it.text("projectId") == projectId && it.text("type") == "standard" && it.text("archivedAt").isEmpty() &&
                it.text("systemChannelType").isEmpty()
        }?.sortedByDescending { it.optInt("unreadCount") }
    }.value
    val channelsLabel = session.proj("navigation.tileLabels.channels")
    val hash = NessieRowLeading.Icon(NessieIconName.Channel)
    val first = channels?.firstOrNull()
    if (first != null) {
        NessieListRow(
            channelsLabel, subtitle = session.projCount("navigation.meta.channels", channels.size),
            leading = hash, accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/channels/${segment(first.id)}") },
        )
    } else if (channels != null) {
        NessieListRow(channelsLabel, subtitle = session.proj("navigation.tiles.noChannelsDescription"), leading = hash)
    }
    NessieListRow(
        session.proj("navigation.tileLabels.people"),
        subtitle = members?.let { session.projCount("navigation.meta.people", it.size) },
        leading = NessieRowLeading.Icon(NessieIconName.Users), accessory = NessieRowAccessory.Chevron,
        onClick = { session.open("${projPath(projectId, "settings")}?tab=people") },
    )
}
