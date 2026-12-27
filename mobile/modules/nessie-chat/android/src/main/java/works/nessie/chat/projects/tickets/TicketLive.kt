package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

private const val STREAM = "/api/v1/messaging/events/stream"
private const val NAMED_EVENTS = "task.updated|task.activity|board.updated"

/** What one frame of the event stream means for the open ticket. */
internal sealed interface TicketLiveFrame {
    /** The frame is about another ticket or another project. */
    data object Other : TicketLiveFrame

    /** The stream connected again, or a writer named no part: every part is read. */
    data object Everything : TicketLiveFrame

    /** The parts of this ticket the frame says changed (`TaskActivityChange`). */
    data class Parts(val names: Set<String>) : TicketLiveFrame
}

/** The frame carries a ticket, a project and the names of the parts that changed, and no content. */
internal fun ticketLiveFrame(event: PageEvent, taskId: String, projectId: String): TicketLiveFrame {
    if (event.name == "connected") return TicketLiveFrame.Everything
    if (event.name !in NAMED_EVENTS.split('|')) return TicketLiveFrame.Other
    val data = try {
        JSONObject(event.data)
    } catch (error: Exception) {
        // A frame that cannot be read says nothing about parts: the ticket is read whole.
        Log.w("NessieProjects", "A ticket event frame was not read", error)
        return TicketLiveFrame.Everything
    }
    return when (event.name) {
        "task.updated" -> if (data.text("taskId") == taskId) {
            TicketLiveFrame.Parts(setOf("checklist", "grouping", "dependencies", "rules"))
        } else TicketLiveFrame.Other
        "task.activity" -> if (data.text("taskId") != taskId) TicketLiveFrame.Other else {
            // A frame without `changes` (a writer on the previous build) means every part.
            val changes = data.optJSONArray("changes") ?: JSONArray()
            val named = List(changes.length()) { changes.optString(it) }.filter(String::isNotBlank).toSet()
            if (named.isEmpty()) TicketLiveFrame.Everything else TicketLiveFrame.Parts(named)
        }
        else -> if (data.text("projectId") == projectId) {
            TicketLiveFrame.Parts(setOf("comments", "evals", "grouping", "dependencies", "rules"))
        } else TicketLiveFrame.Other
    }
}

/**
 * What a colleague, an agent or a connected board changes reaches the open ticket without a reload
 * (docs/standards/ticket-activity.md). Each part is read again through its own entitled read.
 */
@Composable
internal fun TicketLiveUpdates(store: TicketStore) {
    val session = store.session
    var frames by remember(store.taskId) { mutableIntStateOf(0) }
    /** The parts named since the last read; null means every part. */
    var parts by remember(store.taskId) { mutableStateOf<Set<String>?>(emptySet()) }
    LaunchedEffect(store.taskId, LocalGrantRevision.current) {
        if (store.isCreate) return@LaunchedEffect
        var cursor = ""
        while (session.active()) {
            try {
                session.events(STREAM, cursor).collect { event ->
                    if (event.cursor.isNotEmpty()) cursor = event.cursor
                    val frame = ticketLiveFrame(event, store.taskId.orEmpty(), store.projectId)
                    when (frame) {
                        TicketLiveFrame.Other -> Unit
                        TicketLiveFrame.Everything -> parts = null
                        // Once every part is wanted, more names change nothing.
                        is TicketLiveFrame.Parts -> parts = parts?.plus(frame.names)
                    }
                    if (frame !is TicketLiveFrame.Other) frames++
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: PageFailure) {
                if (error.code == "HTTP_401") break
                Log.w("NessieProjects", "The ticket's event stream stopped", error)
            } catch (error: Exception) {
                Log.w("NessieProjects", "The ticket's event stream stopped", error)
            }
            // The stream closed: read again, because what it would have said is not replayed.
            delay(1500)
            parts = null
            frames++
        }
    }
    LaunchedEffect(frames) {
        // A burst of frames lands as one read: the next frame cancels this wait and starts its own.
        if (frames == 0) return@LaunchedEffect
        delay(400)
        val wanted = parts
        parts = emptySet()
        store.refreshLive(wanted)
    }
}
