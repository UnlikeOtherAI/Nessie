package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Keep one pending invalidation during a slow read or a write. Resume with an authorized HTTP read.
 * A null [interval] asks only on an event, as the web does there; [events] narrows which ones count.
 */
@Composable
internal fun InboxLive(
    session: PageSession, path: String, interval: Long?, busy: Boolean, dashboard: String? = null,
    events: Set<String>? = null, refresh: () -> Unit,
) {
    val visible = pageCanAcknowledge()
    val revision = LocalGrantRevision.current
    val working by rememberUpdatedState(busy)
    val reload by rememberUpdatedState(refresh)
    var presented by remember(path, revision) { mutableStateOf(false) }
    LaunchedEffect(session.route.owner, path, revision, visible) {
        if (!visible) return@LaunchedEffect
        val pending = Channel<Unit>(Channel.CONFLATED)
        if (presented) pending.trySend(Unit)
        presented = true
        if (interval != null) launch {
            while (isActive) {
                delay(interval)
                pending.trySend(Unit)
            }
        }
        launch {
            var backoff = 1_000L
            var hasSubscribed = false
            while (isActive && session.active()) {
                val subscribed = AtomicBoolean()
                try {
                    session.inboxActivity(dashboard) {
                        if (it == "subscribed") {
                            subscribed.set(true)
                            // Re-read on reconnect after a drop; skip the initial subscribe right after page mount.
                            if (hasSubscribed) pending.trySend(Unit) else hasSubscribed = true
                        } else if (events == null || it in events) {
                            pending.trySend(Unit)
                        }
                    }
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (error: Exception) {
                    if (error is PageFailure && error.code == "HTTP_401") break
                }
                if (subscribed.get()) backoff = 1_000L
                delay(backoff + kotlin.random.Random.nextLong(500L))
                backoff = (2 * backoff).coerceAtMost(30_000L)
            }
        }
        for (signal in pending) {
            delay(180L)
            snapshotFlow { working }.first { !it }
            pending.tryReceive()
            if (session.active()) reload()
        }
    }
}
