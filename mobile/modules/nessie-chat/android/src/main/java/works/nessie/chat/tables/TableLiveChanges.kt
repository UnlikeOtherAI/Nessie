package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

/** Calls `changed` when another person or an agent writes to a table of this team, and after the
 * socket reconnects, since events sent while it was down are gone. The event does not say which
 * table, so any of the team's reads this one again; a burst of writes is read once. */
@Composable
internal fun TableLiveChanges(session: PageSession, tableId: String, changed: suspend () -> Unit) {
    var heard by remember(tableId) { mutableIntStateOf(0) }
    val visible = pageCanAcknowledge()
    val reread by rememberUpdatedState(changed)
    LaunchedEffect(tableId, LocalGrantRevision.current, visible) {
        if (!visible) return@LaunchedEffect
        var subscriptions = 0
        while (session.active()) {
            try {
                session.inboxActivity { name ->
                    if (name == "table.changed") heard++
                    if (name == "subscribed" && ++subscriptions > 1) heard++
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (error is PageFailure && error.code == "HTTP_401") break
                Log.w("NessieTables", "The activity socket stopped", error)
            }
            delay(1500)
        }
    }
    LaunchedEffect(heard) {
        if (heard == 0) return@LaunchedEffect
        delay(500)
        reread()
    }
}
