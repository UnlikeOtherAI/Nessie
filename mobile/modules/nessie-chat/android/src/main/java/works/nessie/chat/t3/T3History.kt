package works.nessie.chat

import android.os.SystemClock
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Velocity
import androidx.compose.ui.unit.dp

/**
 * Asks for older rows ahead of an upward gesture, as T3 does. It watches what a finger moves, never a layout or a
 * snapshot that arrives.
 */
private class T3LoadAhead(private val model: T3SessionModel, private val density: Float) : NestedScrollConnection {
    private val state: LazyListState = model.keeper.state
    private var requested = ""
    private var previous = 0L
    private var speed = 0f
    private var consecutive = 0

    private val refused get() = model.actions.tried == "history" && model.actions.error != null

    /** A page that did not fill the screen is followed by another. */
    fun arrived() {
        if (consecutive in 1..3 && model.drawnCursor != requested) check(true)
    }

    private fun check(continuing: Boolean) {
        val token = model.drawnCursor
        if (token.isEmpty() || token == requested || model.busy || !model.currentRead) return
        val info = state.layoutInfo
        val visible = info.visibleItemsInfo
        val top = visible.lastOrNull() ?: return
        val viewport = info.viewportSize.height / density
        // LazyColumn measures only visible rows. Estimate remaining space from those rows.
        val average = (top.offset + top.size - visible.first().offset).toFloat() / visible.size
        val remaining = info.totalItemsCount - top.index - 1
        val distance = if (!state.canScrollForward) 0f else
            (remaining * average + top.offset + top.size - info.viewportEndOffset) / density
        val passed = (state.firstVisibleItemIndex * average + state.firstVisibleItemScrollOffset) / density
        val base = minOf(maxOf(700f, viewport * 1.25f), (distance + passed) * 0.65f)
        val threshold = if (continuing) maxOf(500f, viewport * 0.75f)
            else minOf(maxOf(2400f, viewport * 3), base + speed * 0.6f)
        if (distance > threshold) return
        requested = token
        consecutive = if (continuing) consecutive + 1 else 1
        model.earlier()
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
            if (refused) requested = ""
        }
        if (delta > 0f) check(false)
        return Offset.Zero
    }

    override suspend fun onPreFling(available: Velocity): Velocity {
        if (refused) requested = ""
        return Velocity.Zero
    }
}

/**
 * The conversation, drawn from its end. The order of its items is what [T3ScrollKeeper] counts by: a foot, the rows
 * from the last to the first, and a head.
 */
@Composable
internal fun T3History(model: T3SessionModel, drawing: T3Drawing, openThread: (String) -> Unit) {
    val density = LocalDensity.current.density
    val ahead = remember(model, density) { T3LoadAhead(model, density) }
    LaunchedEffect(model.drawnCursor) {
        withFrameNanos { }
        ahead.arrived()
    }
    val rows = remember(drawing) { drawing.rows.asReversed() }
    LazyColumn(Modifier.fillMaxSize().nestedScroll(ahead), model.keeper.state, reverseLayout = true,
        verticalArrangement = Arrangement.Top, horizontalAlignment = Alignment.CenterHorizontally) {
        item("t3-foot") { Spacer(Modifier.height(12.dp)) }
        items(rows, key = { it.id }, contentType = { it["kind"] }) { row ->
            Box(Modifier.widthIn(max = 760.dp).fillMaxWidth().padding(horizontal = 16.dp)) {
                T3RowView(row, drawing.labels, model, openThread)
            }
        }
        item("t3-head") {
            Box(Modifier.fillMaxWidth().heightIn(min = if (model.drawnCursor.isEmpty()) 12.dp else 32.dp),
                contentAlignment = Alignment.Center) {
                if (model.actions.busy == "history") T3Spinner()
                if (rows.isEmpty()) T3Text(model.emptyMessage, Modifier.padding(32.dp), ink = T3Ink.Muted,
                    align = TextAlign.Center)
            }
        }
    }
}
