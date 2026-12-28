package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

internal enum class InboxFeedKind(val liveKey: String) {
    Alerts("alerts"), Threads("inbox-threads");

    fun key(row: JSONObject) = if (this == Alerts) row.id else row.text("rootMessageId")

    // An active thread can move up the list. Its latest reply, not its root, orders the page.
    fun position(row: JSONObject) = if (this == Alerts) row.id else row.obj("latestReply").id
}

/** Only rows beyond the refreshed boundary can still belong to the loaded tail. */
internal fun Feed.withLatestPage(latest: Feed, paged: Boolean, kind: InboxFeedKind): Feed {
    if (!paged || latest.next == null) return latest
    val boundary = latest.items.lastOrNull()?.let(kind::position).orEmpty()
    if (boundary.isEmpty()) return latest
    val index = items.indexOfFirst { kind.position(it) == boundary }
    // Without an overlap, continuing at the old cursor would skip the intervening page.
    if (index < 0 || index == items.lastIndex) return latest
    return copy(items = (latest.items + items.drop(index + 1)).distinctBy(kind::key), count = latest.count)
}

internal data class LiveInboxFeed(val read: Read<Feed>, val page: Feed, val loadMore: (() -> Unit)?)

@Composable
internal fun liveInboxFeed(
    session: PageSession, kind: InboxFeedKind, unread: Boolean, actions: PageActions, load: suspend (String?) -> Feed,
): LiveInboxFeed {
    val (read, state) = pagedFeed(unread, actions, kind::key, load)
    var live by remember(state) { mutableIntStateOf(0) }
    var newest by remember(state) { mutableStateOf<Feed?>(null) }
    InboxLive(session, "${kind.liveKey}:$unread", 15_000L, actions.busy != null || read.loading) { live++ }
    LaunchedEffect(live, state) {
        if (live == 0) return@LaunchedEffect
        try {
            val cursor = state.cursor
            val fresh = load(null)
            if (cursor != state.cursor) return@LaunchedEffect
            newest = (newest ?: state.page).withLatestPage(fresh, cursor != null, kind)
            if (fresh.next == null) state.cursor = null
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // A failed background refresh leaves the visible page and cursor alone.
        }
    }
    val page = newest ?: state.page
    val loadMore: (() -> Unit)? = page.next?.let { next ->
        {
            // Append to what is visible, including any earlier live refreshes.
            state.page = page
            newest = null
            state.cursor = next
        }
    }
    return LiveInboxFeed(read, page, loadMore)
}
