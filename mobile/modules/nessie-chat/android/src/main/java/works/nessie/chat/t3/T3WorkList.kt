package works.nessie.chat

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieFeedback
import works.nessie.ui.NessiePressable

/**
 * Tool calls or agents under each other. An opened group has a box of its own, which scrolls once it is full, so that
 * opening eighty calls does not push the conversation away.
 */
@Composable
internal fun T3WorkList(row: T3Row, model: T3SessionModel, openThread: (String) -> Unit) {
    val gap = Modifier.fillMaxWidth().padding(bottom = if (row.yes("joined")) 0.dp else 3.5.dp)
    when (row.box) {
        "tools" -> T3WorkBox(row.rows.size, 256.dp, fadesAbove = true, gap) { T3WorkLines(row, model, openThread) }
        "thoughts" -> T3WorkBox(row.rows.size, 336.dp, fadesAbove = false, gap.padding(start = 24.5.dp)) {
            Column(Modifier.padding(vertical = 3.5.dp)) {
                for (line in row.rows) key(line.id) { T3Thought(line, row.id, model) }
            }
        }
        else -> Column(gap) { T3WorkLines(row, model, openThread) }
    }
}

@Composable
private fun T3WorkLines(row: T3Row, model: T3SessionModel, openThread: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
        for (line in row.rows) key(line.id) {
            when (line.kind) {
                "subagent" -> T3Subagent(line, openThread)
                "more" -> NessiePressable({ model.toggle(line.group, row.id) },
                    Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 28.dp), NessieFeedback.Fade,
                    contentAlignment = Alignment.CenterStart) { T3Text(line.label, ink = T3Ink.Muted) }
                else -> T3WorkRow(line, row.id, model)
            }
        }
    }
}

/** One thought of an opened group of thoughts, in full. */
@Composable
private fun T3Thought(
    row: T3Row, keeps: String, model: T3SessionModel,
) = T3WorkRead(row, keeps, model) { shown, failed ->
    when {
        shown != null -> T3Markdown(model.session, shown.prose, shown.paths, ink = T3Ink.Muted)
        failed -> T3Text(model.session.dev("detail.bodyUnavailable"), size = T3Size.Tiny, ink = T3Ink.Muted)
        else -> T3Text(row.label, ink = T3Ink.Muted)
    }
}

/** As tall as what it holds, up to T3's limit. An edge fades while there is more past it. */
@Composable
private fun T3WorkBox(count: Int, height: Dp, fadesAbove: Boolean, modifier: Modifier,
    content: @Composable ColumnScope.() -> Unit) {
    val scroll = rememberScrollState()
    val seen = remember { intArrayOf(count, 0) }
    // Whoever reads the last call of a group at work keeps reading the last one.
    LaunchedEffect(count) {
        val follows = count > seen[0] && scroll.value > 0 && scroll.value >= seen[1]
        seen[0] = count
        withFrameNanos { }
        if (follows) scroll.scrollTo(scroll.maxValue)
    }
    LaunchedEffect(scroll) { snapshotFlow { scroll.value }.collect { seen[1] = scroll.maxValue } }
    val paper = T3Ink.Screen.color
    Column(modifier.heightIn(max = height).t3Edges(scroll, paper, fadesAbove).verticalScroll(scroll), content = content)
}

private fun Modifier.t3Edges(scroll: ScrollState, paper: Color, above: Boolean) = drawWithContent {
    drawContent()
    val edge = 12.dp.toPx()
    val clear = paper.copy(alpha = 0f)
    val top = (scroll.value / edge).coerceIn(0f, 1f)
    val bottom = ((scroll.maxValue - scroll.value) / edge).coerceIn(0f, 1f)
    if (above && top > 0) drawRect(Brush.verticalGradient(listOf(paper, clear), 0f, edge),
        size = Size(size.width, edge), alpha = top)
    if (bottom > 0) drawRect(Brush.verticalGradient(listOf(clear, paper), size.height - edge, size.height),
        Offset(0f, size.height - edge), Size(size.width, edge), alpha = bottom)
}
