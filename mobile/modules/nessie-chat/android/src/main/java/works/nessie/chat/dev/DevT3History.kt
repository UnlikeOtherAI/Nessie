package works.nessie.chat

import android.os.SystemClock
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import works.nessie.ui.NessieSpace

/** Newest first in a reversed list. Stable keys keep the same row and pixel offset when
 * older rows arrive. Observe user scrolls and flings, never a layout or a snapshot refresh. */
@Composable
internal fun DevT3History(
    cursor: String, actions: PageActions, load: () -> Unit,
    content: LazyListScope.() -> Unit,
) {
    val state = rememberLazyListState()
    val density = LocalDensity.current.density
    val currentCursor by rememberUpdatedState(cursor)
    val request by rememberUpdatedState(load)
    val connection = remember(state, density) {
        object : NestedScrollConnection {
            var requested = ""
            var consecutive = 0
            var previous = 0L
            var speed = 0f

            fun check(continuing: Boolean) {
                val token = currentCursor
                if (token.isBlank() || token == requested || actions.busy != null) return
                val info = state.layoutInfo
                val visible = info.visibleItemsInfo
                val top = visible.lastOrNull() ?: return
                val viewport = info.viewportSize.height / density
                // LazyColumn measures only visible rows. Estimate remaining space from those rows.
                val average = (top.offset + top.size - visible.first().offset).toFloat() / visible.size
                val remaining = info.totalItemsCount - top.index - 1
                val distance = if (!state.canScrollForward) 0f else
                    (remaining * average + top.offset + top.size - info.viewportEndOffset) / density
                val range = distance + (state.firstVisibleItemIndex * average + state.firstVisibleItemScrollOffset) / density
                val base = minOf(maxOf(700f, viewport * 1.25f), range * 0.65f)
                val threshold = if (continuing) maxOf(500f, viewport * 0.75f)
                    else minOf(maxOf(2400f, viewport * 3), base + speed * 0.6f)
                if (distance > threshold) return
                requested = token
                consecutive = if (continuing) consecutive + 1 else 1
                request()
            }

            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                val time = SystemClock.uptimeMillis()
                val elapsed = time - previous
                previous = time
                val delta = available.y / density
                speed = if (elapsed in 1..400) speed * 0.6f +
                    (delta * 1000 / maxOf(elapsed, 8L)).coerceIn(-8000f, 8000f) * 0.4f else 0f
                if (delta < -1f) {
                    consecutive = 0
                    if (actions.tried == "history" && actions.error != null) requested = ""
                }
                if (delta > 0f) check(false)
                return Offset.Zero
            }

            override suspend fun onPreFling(available: Velocity): Velocity {
                if (actions.tried == "history" && actions.error != null) requested = ""
                return Velocity.Zero
            }
        }
    }
    LaunchedEffect(cursor) {
        if (connection.consecutive in 1..3 && cursor != connection.requested) {
            withFrameNanos { }
            connection.check(true)
        }
    }
    LazyColumn(
        state = state, reverseLayout = true,
        modifier = Modifier.fillMaxSize().nestedScroll(connection),
        contentPadding = PaddingValues(vertical = NessieSpace.s16),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s16, androidx.compose.ui.Alignment.Bottom),
        content = content,
    )
}
