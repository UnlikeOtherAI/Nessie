package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** One agent thread's messages as the sender timeline reads them, and how to reach further back. */
internal class InboxAgentThread(
    val channel: String, val thread: String, val rows: List<JSONObject>, val earlier: (() -> Unit)?,
)

/** Reads one agent thread and hands its messages to the timeline, so they stand among the emails by time. */
@Composable
internal fun InboxAgentThreadReader(
    session: PageSession, activity: JSONObject, actions: PageActions,
    report: (String, InboxAgentThread?) -> Unit,
) {
    val thread = segment(activity.text("threadId"))
    val channel = segment(activity.text("channelId"))
    if (thread.isBlank() || channel.isBlank()) return
    var before by remember(thread, LocalGrantRevision.current, actions.version) { mutableStateOf("") }
    var later by remember(thread, LocalGrantRevision.current, actions.version) {
        mutableStateOf(emptyList<JSONObject>())
    }
    val read = readPage(Triple(channel, thread, LocalGrantRevision.current to before), actions.version) {
        session.ticketAccess(activity.getString("channelId"), activity.getString("threadId"))
        session.page(clientsQuery("/api/v1/messaging/threads/$thread/messages",
            mapOf("before" to before.ifEmpty { null })))
    }
    if (read.failed) NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
    LaunchedEffect(thread, read.value, read.failed) {
        val page = read.value
        if (read.failed || page == null) {
            if (read.failed) report(thread, null)
            return@LaunchedEffect
        }
        val rows = (page.rows("data") + later).distinctBy { it.id }.filter { it.text("role") != "system" }
        val cursor = page.obj("meta").text("nextCursor")
        report(thread, InboxAgentThread(channel, thread, rows,
            if (cursor.isEmpty() || cursor == before) null else ({ later = rows; before = cursor })))
    }
    DisposableEffect(thread) { onDispose { report(thread, null) } }
}
