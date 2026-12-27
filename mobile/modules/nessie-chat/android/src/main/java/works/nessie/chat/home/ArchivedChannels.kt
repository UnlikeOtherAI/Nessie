package works.nessie.chat

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/** The archived rooms of a room list read with them in it, by name (`archived-channels.tsx` on the web). */
internal fun archivedRooms(rooms: List<JSONObject>): List<DirectoryRow> = rooms.filter {
    it.text("archivedAt").isNotEmpty() && it.text("type") != "dm" && it.text("dashboardId").isEmpty() &&
        it.text("systemChannelType") != "client_channel" && it.text("scope") != "clients" &&
        it.text("projectId").isNotEmpty() && it.text("projectName").isNotEmpty()
}.map {
    DirectoryRow(it.directoryName, "/channels/" + segment(it.id),
        if (it.text("visibility") == "protected") NessieIconName.Lock else NessieIconName.Channel,
        roomId = it.id, hint = if (it.text("scope") == "standalone") "" else it.text("projectName"))
}.sortedBy { it.title.lowercase() }

/**
 * The way back to an archived channel: a section that starts folded and reads its rooms only while open.
 * Opening a room offers Unarchive in the conversation's info.
 */
@Composable
internal fun ArchivedChannels(
    session: PageSession, version: Int, isOpen: Boolean, toggle: () -> Unit, retry: () -> Unit,
    open: (DirectoryRow) -> Unit,
) {
    val t = session.copy
    Column(Modifier.fillMaxWidth()) {
        NessieSectionHeader(t("Archived channels"), isExpanded = isOpen, onToggle = { toggle() })
        if (isOpen) {
            val read = readPage(session.route.owner, version) {
                session.page("/api/v1/messaging/channels?includeArchived=true").rows("data")
            }
            val rooms = read.value?.let(::archivedRooms)
            when {
                rooms == null && read.failed -> NessieErrorState(
                    t("Archived channels could not be loaded."), layout = NessieStateLayout.Inline, onRetry = retry)
                rooms == null -> NessieSpinner(label = t("Loading…"))
                rooms.isEmpty() -> PageNote(t("There are no archived channels."))
                else -> rooms.forEach { row ->
                    NessieListRow(row.title, subtitle = row.hint.ifEmpty { null },
                        leading = NessieRowLeading.Icon(row.icon), onClick = { open(row) })
                }
            }
        }
    }
}
