package works.nessie.family.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.toggleableState
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import works.nessie.ui.NessieIcon
import works.nessie.ui.NessieIconName
import works.nessie.ui.NessieIconSize

/** Where the short stroke of a tick ends, as a part of the whole. */
private const val CHECK_CORNER = 0.36f

/** A tick: an empty ring, or blue with a check drawn into it. */
@Composable
fun FamTick(isOn: Boolean, modifier: Modifier = Modifier, size: Dp = FamSize.tick * unit) {
    val palette = LocalFamPalette.current
    val drawn by animateFloatAsState(if (isOn) 1f else 0f, tween(FamMotion.tick), label = "tick")
    val fill by animateColorAsState(
        if (isOn) palette.action else Color.Transparent, tween(FamMotion.tick), label = "fill")
    val ring = if (isOn) palette.action else palette.mark
    Canvas(modifier.size(size)) {
        val side = this.size.width
        val line = (if (size > 40.dp) 2.5f else 1.6f) * density
        drawCircle(fill)
        drawCircle(ring, radius = (side - line) / 2, style = Stroke(line))
        if (drawn > 0f) {
            val inset = side * 0.28f
            val room = side - inset * 2
            fun at(x: Float, y: Float) = Offset(inset + room * x, inset + room * y)
            val start = at(0f, 0.56f)
            val corner = at(CHECK_CORNER, 0.88f)
            val end = at(1f, 0.12f)
            val first = (drawn / CHECK_CORNER).coerceAtMost(1f)
            val second = ((drawn - CHECK_CORNER) / (1 - CHECK_CORNER)).coerceAtLeast(0f)
            val stroke = side * 0.09f
            drawLine(palette.onAction, start, start + (corner - start) * first, stroke, StrokeCap.Round)
            if (second > 0f) {
                drawLine(palette.onAction, corner, corner + (end - corner) * second, stroke, StrokeCap.Round)
            }
        }
    }
}

/** Something to tick off: the tick is its own target, and the words open it. */
@Composable
fun FamTickRow(
    title: String, isDone: Boolean, tickLabel: String, openLabel: String, onToggle: () -> Unit, onOpen: () -> Unit,
    modifier: Modifier = Modifier, note: String? = null, isLate: Boolean = false,
    trailing: (@Composable () -> Unit)? = null,
) {
    val palette = LocalFamPalette.current
    val press = LocalFamView.current.press
    Row(
        modifier.fillMaxWidth().heightIn(min = maxOf(FamSize.row, press)),
        horizontalArrangement = Arrangement.spacedBy(FamSpace.small), verticalAlignment = Alignment.CenterVertically,
    ) {
        FamFade(
            onToggle, Modifier.semantics { toggleableState = ToggleableState(isDone) }, role = Role.Checkbox,
            label = tickLabel,
        ) {
            Box(Modifier.heightIn(min = press).padding(end = FamSpace.small), contentAlignment = Alignment.Center) {
                FamTick(isDone)
            }
        }
        FamPress(onOpen, Modifier.weight(1f), spread = FamSpace.tight, label = openLabel) {
            Column(
                Modifier.fillMaxWidth().heightIn(min = press).padding(vertical = FamSpace.tight),
                verticalArrangement = Arrangement.spacedBy(FamSpace.hair, Alignment.CenterVertically),
            ) {
                FamText(title, FamType.Body, colour = if (isDone) palette.inkMuted else palette.ink, isStruck = isDone)
                if (!note.isNullOrEmpty() && !isDone) {
                    FamText(note, FamType.Note, colour = if (isLate) palette.danger else palette.inkMuted)
                }
            }
        }
        trailing?.invoke()
    }
}

/** A young child's job: one thing and one large tick. */
@Composable
fun FamJobCard(title: String, label: String, isDone: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val palette = LocalFamPalette.current
    val shape = RoundedCornerShape(FamRadius.tile)
    FamFade(
        onClick, modifier.fillMaxWidth().semantics { toggleableState = ToggleableState(isDone) }, role = Role.Checkbox,
        label = label,
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .background(if (isDone) palette.goodSoft else Color.Transparent, shape)
                .border(1.dp, if (isDone) Color.Transparent else palette.line, shape)
                .padding(horizontal = 20.dp, vertical = 18.dp),
            horizontalArrangement = Arrangement.spacedBy(FamSpace.pad), verticalAlignment = Alignment.CenterVertically,
        ) {
            FamText(title, FamType.Lead, Modifier.weight(1f))
            FamTick(isDone, size = 60.dp)
        }
    }
}

/** Things side by side, as many as fit, every row as tall as its tallest. */
@Composable
fun <Item> FamGrid(
    items: List<Item>, minimum: Dp, modifier: Modifier = Modifier, gap: Dp = FamSpace.inner,
    cell: @Composable (Item) -> Unit,
) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val columns = ((maxWidth + gap) / (minimum + gap)).toInt().coerceAtLeast(1)
        Column(verticalArrangement = Arrangement.spacedBy(gap)) {
            items.chunked(columns).forEach { row ->
                Row(Modifier.height(IntrinsicSize.Max), horizontalArrangement = Arrangement.spacedBy(gap)) {
                    row.forEach {
                        Box(Modifier.weight(1f).fillMaxHeight(), propagateMinConstraints = true) { cell(it) }
                    }
                    repeat(columns - row.size) { Box(Modifier.weight(1f)) }
                }
            }
        }
    }
}

/** Helpers side by side, as many as fit. */
@Composable
fun <Item> FamHelperGrid(items: List<Item>, modifier: Modifier = Modifier, cell: @Composable (Item) -> Unit) {
    FamGrid(items, LocalFamView.current.portrait + 40.dp, modifier, cell = cell)
}

/**
 * A helper: its picture on a plain tile, its name, and what it is for. A young child's tile leaves
 * the job out.
 */
@Composable
fun FamHelperTile(
    name: String, portrait: Painter?, onClick: () -> Unit, modifier: Modifier = Modifier, job: String? = null,
) {
    val palette = LocalFamPalette.current
    val view = LocalFamView.current
    val isCentred = view == FamView.Young
    FamFade(onClick, modifier, label = if (job.isNullOrEmpty()) name else "$name, $job") {
        Column(
            Modifier
                .fillMaxWidth()
                .fillMaxHeight()
                .background(palette.surface, RoundedCornerShape(FamRadius.tile))
                .padding(14.dp),
            horizontalAlignment = if (isCentred) Alignment.CenterHorizontally else Alignment.Start,
        ) {
            Box(Modifier.height(view.portrait), contentAlignment = Alignment.Center) {
                if (portrait != null) Image(portrait, null, Modifier.size(view.portrait))
                else NessieIcon(NessieIconName.Bot, size = NessieIconSize.Hero, tint = palette.inkMuted)
            }
            FamText(name, FamType.Section, Modifier.padding(top = 10.dp), align = TextAlign.Start)
            if (!job.isNullOrEmpty()) FamText(job, FamType.Note, colour = palette.inkMuted)
        }
    }
}
