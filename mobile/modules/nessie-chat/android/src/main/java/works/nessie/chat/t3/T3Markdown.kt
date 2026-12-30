package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.Measurable
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName

/** An agent's words as T3 sets them: 16-point text, code without a tile, files as chips with their own icon. */
@Composable
internal fun T3Markdown(
    session: PageSession, text: String, files: Map<String, T3FileChip>, modifier: Modifier = Modifier.fillMaxWidth(),
    ink: T3Ink = T3Ink.Foreground,
) {
    val handler = LocalUriHandler.current
    val openThread = LocalT3Navigation.current.open
    val follow = remember(session, handler, openThread) {
        { url: String ->
            if (session.active()) {
                when (t3Link(url)) {
                    T3Link.Thread -> openThread(url)
                    T3Link.App -> session.open(url)
                    T3Link.GitHub, T3Link.Web -> if (!session.follow(url)) runCatching { handler.openUri(url) }
                    T3Link.None -> Unit
                }
            }
        }
    }
    val parts = remember(text) { transcriptParts(text) }
    SelectionContainer(modifier) { T3Blocks(parts, ink, files, follow) }
}

@Composable
private fun T3Blocks(
    parts: List<TranscriptPart>, ink: T3Ink, files: Map<String, T3FileChip>, follow: (String) -> Unit,
) {
    Column {
        parts.forEachIndexed { index, part ->
            val previous = parts.getOrNull(index - 1)
            // The lines of a list follow each other as the lines of a paragraph do.
            val gap = if (previous == null || (part.marker != null && previous.marker != null)) 0.dp else 8.dp
            Box(Modifier.padding(top = gap)) { T3Block(part, index == 0, ink, files, follow) }
        }
    }
}

@Composable
private fun T3Block(
    part: TranscriptPart, first: Boolean, ink: T3Ink, files: Map<String, T3FileChip>, follow: (String) -> Unit,
) {
    val marker = part.marker
    when {
        part.code -> T3Code(part.language, part.text)
        part.rule -> Box(Modifier.padding(vertical = 8.dp).fillMaxWidth().height(1.dp).t3Fill(T3Ink.Border))
        part.quote -> Row(Modifier.height(IntrinsicSize.Min)) {
            Box(Modifier.width(2.dp).fillMaxHeight().t3Fill(T3Ink.Border))
            Box(Modifier.padding(start = 12.dp)) { T3Blocks(part.children, ink, files, follow) }
        }
        marker != null -> Row(Modifier.padding(start = 12.dp * part.indent)) {
            val checked = part.checked
            if (checked != null) {
                Box(Modifier.padding(top = 3.dp, end = 10.dp)) {
                    NessieIcon(if (checked) NessieIconName.CheckboxOn else NessieIconName.CheckboxOff,
                        t3Scaled(16.dp), (if (checked) T3Ink.Link else T3Ink.Muted).color)
                }
            } else {
                T3Text(marker, Modifier.widthIn(min = t3Scaled(if (marker == "•") 8.dp else 18.dp)), T3Size.Body,
                    ink = ink, align = TextAlign.End, digits = true)
                Box(Modifier.width(t3Scaled(12.dp)))
            }
            T3Words(part.source, Modifier.weight(1f), ink = ink, files = files, follow = follow)
        }
        part.table.isNotEmpty() -> T3Table(part, ink, files, follow)
        part.heading -> T3Words(
            part.source, Modifier.padding(top = if (first) 0.dp else 8.dp).semantics { heading() },
            maxOf(15f, 23f - 2f * part.level.coerceAtLeast(1)), FontWeight.Bold, ink, files = files, follow = follow)
        else -> T3Words(part.source, ink = ink, files = files, follow = follow)
    }
}

/** Columns as wide as their longest cell, up to 260 points, in a frame that scrolls sideways. */
@Composable
private fun T3Table(
    part: TranscriptPart, ink: T3Ink, files: Map<String, T3FileChip>, follow: (String) -> Unit,
) {
    val shape = RoundedCornerShape(8.dp)
    val edge = T3Ink.Border.color
    val columns = part.columns.size
    Box(Modifier.padding(vertical = 4.dp).horizontalScroll(rememberScrollState())) {
        Layout(modifier = Modifier.clip(shape).border(0.5.dp, edge, shape), content = {
            part.table.forEachIndexed { row, cells ->
                cells.forEachIndexed { column, cell ->
                    val align = when (part.columns[column]) {
                        TranscriptColumn.Start -> TextAlign.Start
                        TranscriptColumn.Center -> TextAlign.Center
                        TranscriptColumn.End -> TextAlign.End
                    }
                    val header = row == 0
                    val ground = if (header) T3Ink.Code.color else Color.Transparent
                    Box(Modifier.background(ground).drawBehind {
                        val line = 0.5.dp.toPx()
                        if (!header) drawLine(edge, Offset.Zero, Offset(this.size.width, 0f), line)
                        if (column > 0) drawLine(edge, Offset.Zero, Offset(0f, this.size.height), line)
                    }.padding(horizontal = 10.dp, vertical = 7.dp)) {
                        T3Words(cell, Modifier.fillMaxWidth(), align = align, ink = ink, files = files,
                            follow = follow, weight = if (header) FontWeight.Bold else FontWeight.Normal)
                    }
                }
            }
        }) { cells, _ ->
            val limit = 280.dp.roundToPx()
            fun column(index: Int): List<Measurable> = cells.filterIndexed { at, _ -> at % columns == index }
            val widths = List(columns) { index ->
                column(index).maxOf { it.maxIntrinsicWidth(Constraints.Infinity) }.coerceAtMost(limit)
            }
            val heights = cells.chunked(columns).map { row ->
                row.mapIndexed { index, cell -> cell.minIntrinsicHeight(widths[index]) }.max()
            }
            val placed = cells.mapIndexed { at, cell ->
                cell.measure(Constraints.fixed(widths[at % columns], heights[at / columns]))
            }
            layout(widths.sum(), heights.sum()) {
                placed.forEachIndexed { at, cell ->
                    cell.placeRelative(widths.take(at % columns).sum(), heights.take(at / columns).sum())
                }
            }
        }
    }
}
