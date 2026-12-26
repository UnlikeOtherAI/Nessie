package works.nessie.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.sp

/** Positions are measured as fractions of the same elapsed-time window for every lane. */
data class NessieCalendarSpan(val start: Double, val end: Double)
data class NessieCalendarTick(val position: Double, val label: String)

/**
 * [label] is what a screen reader says. A block with a [title] is a card that
 * shows it, with its [detail] beneath, once it is as wide as a finger; one
 * without is a plain bar.
 */
data class NessieCalendarBlock(
    val span: NessieCalendarSpan,
    val label: String,
    val tone: NessieTone = NessieTone.Info,
    val title: String? = null,
    val detail: String = "",
    val onClick: (() -> Unit)? = null,
)

data class NessieCalendarLane(
    val label: String,
    val detail: String = "",
    val working: List<NessieCalendarSpan> = emptyList(),
    val blocks: List<NessieCalendarBlock> = emptyList(),
    val onLabelClick: (() -> Unit)? = null,
)

internal fun calendarTracks(blocks: List<NessieCalendarBlock>): List<List<NessieCalendarBlock>> {
    val tracks = mutableListOf<MutableList<NessieCalendarBlock>>()
    for (block in blocks.sortedBy { it.span.start }) {
        val span = block.span
        if (!span.start.isFinite() || !span.end.isFinite() || span.start >= span.end ||
            span.end <= 0 || span.start >= 1) continue
        val track = tracks.firstOrNull { it.last().span.end <= span.start }
        if (track == null) tracks.add(mutableListOf(block)) else track.add(block)
    }
    return tracks
}

@Composable
fun NessieCalendarGrid(
    ticks: List<NessieCalendarTick>,
    lanes: List<NessieCalendarLane>,
    modifier: Modifier = Modifier,
    now: Double? = null,
) {
    val palette = LocalNessiePalette.current
    // Two lines of a card, however large the text is.
    val cardHeight = with(LocalDensity.current) { NessieSize.touchTarget.value.sp.toDp() }
        .coerceAtLeast(NessieSize.touchTarget)
    val marks = ticks.filter { it.position in 0.0..1.0 }.distinctBy { it.position }.sortedBy { it.position }
    val closed = marks.lastOrNull()?.position == 1.0
    fun boundary(index: Int): Float {
        val mark = marks.getOrNull(index) ?: return 1f
        if (!closed) return mark.position.toFloat()
        if (index == 0) return 0f
        return ((marks[index - 1].position + mark.position) / 2).toFloat()
    }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        // A start label owns the interval up to the next tick. When the axis
        // includes both ends, split the intervals between neighboring labels.
        BoxWithConstraints(Modifier.fillMaxWidth().heightIn(min = NessieSpace.s24)) {
            val plotWidth = maxWidth
            for ((index, mark) in marks.withIndex()) {
                val start = boundary(index)
                NessieText(mark.label, Modifier.absoluteOffset(x = plotWidth * start)
                    .width(plotWidth * (boundary(index + 1) - start)).padding(horizontal = NessieSpace.s2),
                    role = NessieTextRole.Caption, textAlign = when {
                        mark.position == 1.0 -> TextAlign.Right
                        !closed || index == 0 -> TextAlign.Left
                        else -> TextAlign.Center
                    })
            }
        }
        for (lane in lanes) {
            if (lane.label.isNotBlank()) {
                if (lane.onLabelClick != null) NessieLink(lane.label, lane.onLabelClick)
                else NessieText(lane.label, role = NessieTextRole.CaptionStrong)
            }
            if (lane.detail.isNotBlank()) NessieText(lane.detail, role = NessieTextRole.Caption)
            val tracks = calendarTracks(lane.blocks).ifEmpty { listOf(emptyList()) }
            Box(Modifier.fillMaxWidth()) {
                Canvas(Modifier.matchParentSize()) {
                    drawRect(palette.surfacePressed)
                    for (span in lane.working) {
                        if (!span.start.isFinite() || !span.end.isFinite()) continue
                        val left = span.start.coerceIn(0.0, 1.0).toFloat() * size.width
                        val right = span.end.coerceIn(0.0, 1.0).toFloat() * size.width
                        if (right > left) drawRect(palette.surface, Offset(left, 0f), Size(right - left, size.height))
                    }
                    for (mark in marks) {
                        val x = mark.position.toFloat() * size.width
                        drawLine(palette.divider, Offset(x, 0f), Offset(x, size.height))
                    }
                    if (now != null && now in 0.0..1.0) {
                        val x = now.toFloat() * size.width
                        drawLine(palette.accent, Offset(x, 0f), Offset(x, size.height), NessieSpace.s2.toPx())
                    }
                }
                Column {
                    for (track in tracks) {
                        BoxWithConstraints(Modifier.fillMaxWidth()
                            .height(if (track.any { it.title != null }) cardHeight else NessieSize.touchTarget)) {
                            val plotWidth = maxWidth
                            for (block in track) {
                                val left = block.span.start.coerceIn(0.0, 1.0).toFloat()
                                val right = block.span.end.coerceIn(0.0, 1.0).toFloat()
                                val action = block.onClick
                                Box(
                                    Modifier.absoluteOffset(x = plotWidth * left)
                                        .width(plotWidth * (right - left)).fillMaxHeight()
                                        .then(if (action == null) Modifier else
                                            Modifier.clickable(role = Role.Button, onClick = action))
                                        .semantics { contentDescription = block.label },
                                    contentAlignment = Alignment.Center,
                                ) {
                                    if (block.title == null) Box(Modifier.fillMaxWidth().height(NessieSpace.s16)
                                        .background(palette.toneFill(block.tone)))
                                    else CalendarCard(block.title, block.detail, block.tone,
                                        isNamed = plotWidth * (right - left) >= NessieSize.touchTarget)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/** The block itself is read out whole, so its card is only drawn. */
@Composable
private fun CalendarCard(title: String, detail: String, tone: NessieTone, isNamed: Boolean) {
    val palette = LocalNessiePalette.current
    Row(
        Modifier.fillMaxSize().padding(top = NessieSpace.s2, end = NessieSpace.s2, bottom = NessieSpace.s2)
            .clip(RoundedCornerShape(NessieRadius.xs)).background(palette.toneSoft(tone)).clearAndSetSemantics {},
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.width(NessieSpace.s4).fillMaxHeight().background(palette.toneFill(tone)))
        if (isNamed) Column(Modifier.padding(horizontal = NessieSpace.s4)) {
            NessieText(title, role = NessieTextRole.CaptionStrong, tint = palette.toneText(tone), maxLines = 1)
            if (detail.isNotEmpty()) {
                NessieText(detail, role = NessieTextRole.Caption, tint = palette.toneText(tone), maxLines = 1)
            }
        }
    }
}
