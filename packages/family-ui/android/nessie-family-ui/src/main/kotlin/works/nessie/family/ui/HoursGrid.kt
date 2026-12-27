package works.nessie.family.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.layoutId
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * Something in a day: at a time, or, on the shelf above the hours, lasting the day or to be done on
 * it. `start` and `end` are minutes from the day's midnight; an entry on the shelf leaves them out.
 */
data class FamHourEntry(
    val id: String,
    val title: String,
    val colour: FamPersonColour,
    /** Everything the block says, for TalkBack. */
    val label: String,
    /** "17:00-17:30", under the title where there is room. */
    val time: String? = null,
    val start: Int = 0,
    val end: Int = 0,
    val isJob: Boolean = false,
    val isDone: Boolean = false,
    /** It has ended. */
    val isOver: Boolean = false,
    /** It overlaps another of the same person's. */
    val isClash: Boolean = false,
    /** Just added. */
    val isMarked: Boolean = false,
    val onClick: (() -> Unit)? = null,
)

data class FamHoursDay(
    val id: String,
    /** "Thu". */
    val name: String,
    /** "24". */
    val date: String,
    val isToday: Boolean,
    /** What lasts the whole day, and what is to be done on it. */
    val shelf: List<FamHourEntry>,
    val entries: List<FamHourEntry>,
    /** What a press on an empty hour does, in words. */
    val addLabel: String,
    val onAdd: () -> Unit,
)

/** The day in hand of a week, against one of the others. */
private const val WIDE_DAY = 1.8f

/** Under this many minutes a block has room for one line. */
private const val ONE_LINE = 45
private const val HOUR = 60

/** A narrower block writes its words smaller and leaves its time to the hours beside it. */
private val ROOMY = 104.dp

/** The same where a time says "10:00 AM". */
private val ROOMY_LONG = 132.dp

/**
 * A block narrower than this many times that has no room for its time beside its title. The shelf has
 * it below then, and a block of one line leaves it to the hours beside it.
 */
private const val BESIDE = 1.7f

/**
 * A day, or seven beside each other, against the clock. Above the hours stands what has none: whole
 * days and jobs. Overlapping entries stand side by side. In a week the day in hand, `wide`, is drawn
 * wider than the others. `hourLabel` says "17:00" for 17; `now` is minutes since midnight, for the
 * line on today. Today by itself opens at the present hour, with what is over behind a press:
 * `earlierLabel` says "Earlier (2)" for it.
 */
@Composable
fun FamHours(
    days: List<FamHoursDay>, shelfLabel: String, now: Int?, earlierLabel: (Int) -> String, hourLabel: (Int) -> String,
    modifier: Modifier = Modifier, wide: String? = null,
) = BoxWithConstraints(modifier.fillMaxWidth()) {
    val palette = LocalFamPalette.current
    val isWeek = days.size > 1
    // The day whose earlier hours somebody asked for.
    var whole by rememberSaveable { mutableStateOf<String?>(null) }
    val today = days.firstOrNull()?.takeIf { !isWeek && it.isToday }?.id
    val present = now?.takeIf { today != null }?.let { it / HOUR * HOUR }
    val isWhole = today != null && today == whole
    val shown = remember(days, present, isWhole) { FamHourMath.shown(days.flatMap(::spans), present, isWhole) }
    val earlier = remember(days, shown) {
        days.sumOf { it.entries.size - FamHourMath.places(spans(it), shown).size }
    }
    val parts = days.fold(0f) { sum, day -> sum + share(days, day, wide) }
    val roomy = (if (famHasLongTimes(LocalConfiguration.current.locales[0])) ROOMY_LONG else ROOMY) * unit
    // How wide a day is drawn.
    val forDays = maxWidth - FamSize.gutter * unit
    val across = { day: FamHoursDay -> forDays * (share(days, day, wide) / parts) }
    Column(Modifier.fillMaxWidth()) {
        if (isWeek) {
            Tracks(days, wide, Modifier.height(IntrinsicSize.Min), {}) { Heading(it) }
            FamLine()
        }
        if (days.any { it.shelf.isNotEmpty() }) {
            Tracks(days, wide, Modifier.height(IntrinsicSize.Min), {
                FamText(
                    shelfLabel, FamType.Small, Modifier.padding(top = 7.dp, end = FamSpace.tight),
                    colour = palette.inkMuted, maxLines = 2, isHeading = true,
                )
            }) { Shelf(it, isWeek, isTight = across(it) < roomy, isNarrow = across(it) < roomy * BESIDE) }
            if (isWeek) FamLine() else Box(Modifier.height(10.dp))
        }
        if (earlier > 0) {
            FamLink(
                earlierLabel(earlier), { whole = today },
                Modifier.padding(start = FamSize.gutter * unit, top = 6.dp, bottom = 16.dp),
            )
        }
        val hour = FamSize.hour * unit
        val room = Modifier.padding(top = 9.dp * unit).height(hour * shown.count())
        Tracks(days, wide, room, { Axis(shown, hour, hourLabel) }) { day ->
            DayColumn(day, shown, hour, now, across(day), roomy)
        }
    }
}

private fun share(days: List<FamHoursDay>, day: FamHoursDay, wide: String?): Float =
    if (days.size > 1 && day.id == wide) WIDE_DAY else 1f

private fun spans(day: FamHoursDay) = day.entries.map { FamHourMath.Span(it.id, it.start, it.end) }

/**
 * A gutter for the hours, then the days. Every row of a week lies on the same tracks, with a
 * hairline before each day.
 */
@Composable
private fun Tracks(
    days: List<FamHoursDay>, wide: String?, modifier: Modifier, first: @Composable () -> Unit,
    day: @Composable (FamHoursDay) -> Unit,
) {
    val line = LocalFamPalette.current.line
    val edge = if (days.size < 2) Modifier else Modifier.drawBehind {
        drawLine(line, Offset(0f, 0f), Offset(0f, size.height), strokeWidth = 1.dp.toPx())
    }
    Row(modifier.fillMaxWidth()) {
        Box(Modifier.width(FamSize.gutter * unit)) { first() }
        for (one in days) {
            Box(Modifier.weight(share(days, one, wide)).fillMaxHeight().then(edge)) { day(one) }
        }
    }
}

@Composable
private fun Heading(day: FamHoursDay) {
    val palette = LocalFamPalette.current
    Column(Modifier.padding(FamSpace.small).semantics(mergeDescendants = true) { heading() }) {
        FamText(day.name, FamType.Note, colour = if (day.isToday) palette.link else palette.inkMuted, maxLines = 1)
        FamText(
            day.date, FamType.Section, colour = if (day.isToday) palette.link else palette.ink,
            weight = FontWeight.W500, isNumbers = true,
        )
    }
}

@Composable
private fun Shelf(day: FamHoursDay, isWeek: Boolean, isTight: Boolean, isNarrow: Boolean) {
    val room = if (isWeek) Modifier.padding(FamSpace.tight, 6.dp) else Modifier
    Column(room.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(FamSpace.tight)) {
        for (entry in day.shelf) Block(entry, BlockShape.Shelf, isTight, Modifier.fillMaxWidth(), isNarrow)
    }
}

@Composable
private fun Axis(shown: IntRange, hour: Dp, hourLabel: (Int) -> String) {
    val palette = LocalFamPalette.current
    val line = FamType.Small.line.dp * unit
    Box(Modifier.clearAndSetSemantics {}) {
        for (value in shown) {
            FamText(
                hourLabel(value), FamType.Small, Modifier.offset(y = hour * (value - shown.first) - line / 2),
                colour = palette.inkMuted, maxLines = 1, isNumbers = true,
            )
        }
    }
}

private const val EMPTY = "empty"
private const val NOW = "now"

/** The empty day to press, the blocks at their hours and lanes, and the line of now over them. */
@Composable
private fun DayColumn(day: FamHoursDay, shown: IntRange, hour: Dp, now: Int?, across: Dp, roomy: Dp) {
    val palette = LocalFamPalette.current
    val places = remember(day.entries, shown) { FamHourMath.places(spans(day), shown) }
    val entries = remember(day.entries) { day.entries.associateBy { it.id } }
    val add = day.addLabel
    val line = now?.takeIf { day.isToday && it >= shown.first * HOUR && it <= (shown.last + 1) * HOUR }
    Layout(
        content = {
            Box(
                Modifier
                    .layoutId(EMPTY)
                    .clickable(remember { MutableInteractionSource() }, null, role = Role.Button, onClick = day.onAdd)
                    .semantics { contentDescription = add }
                    .drawBehind {
                        for (index in 0 until shown.count()) {
                            val y = hour.toPx() * index
                            drawLine(palette.line, Offset(0f, y), Offset(size.width, y), strokeWidth = 1.dp.toPx())
                        }
                    },
            )
            for (place in places) {
                entries[place.key]?.let { entry ->
                    val shape = if (place.end - place.start < ONE_LINE) BlockShape.Line else BlockShape.Full
                    val width = across / place.lanes
                    Block(entry, shape, width < roomy, Modifier.layoutId(place), isNarrow = width < roomy * BESIDE)
                }
            }
            if (line != null) NowLine(Modifier.layoutId(NOW))
        },
        modifier = Modifier.fillMaxSize().testTag("fam.hours." + day.id),
    ) { measurables, constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        fun top(minutes: Int) = ((minutes / HOUR.toFloat() - shown.first) * hour.toPx()).toInt()
        val gap = 1.dp.roundToPx()
        val drawn = measurables.map { part ->
            when (val id = part.layoutId) {
                is FamHourMath.Place -> {
                    val lane = width / id.lanes
                    val tall = top(id.end) - top(id.start) - gap
                    val room = Constraints.fixed((lane - gap).coerceAtLeast(0), tall.coerceAtLeast(0))
                    Triple(part.measure(room), lane * id.lane, top(id.start))
                }
                NOW -> {
                    val dot = 4.dp.roundToPx()
                    Triple(part.measure(Constraints.fixedWidth(width + dot)), -dot, top(line ?: 0) - dot)
                }
                else -> Triple(part.measure(Constraints.fixed(width, height)), 0, 0)
            }
        }
        layout(width, height) { for ((part, x, y) in drawn) part.place(x, y) }
    }
}

@Composable
private fun NowLine(modifier: Modifier) {
    val palette = LocalFamPalette.current
    Row(modifier.height(8.dp).clearAndSetSemantics {}, verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).background(palette.link, CircleShape))
        Box(Modifier.weight(1f).height(1.5.dp).background(palette.link))
    }
}

private enum class BlockShape { Full, Line, Shelf }

@Composable
private fun Block(
    entry: FamHourEntry, shape: BlockShape, isTight: Boolean, modifier: Modifier, isNarrow: Boolean = false,
) {
    val palette = LocalFamPalette.current
    val ink = entry.colour.ink(palette)
    val corner = RoundedCornerShape(FamRadius.block)
    val hasRing = shape == BlockShape.Shelf && entry.isJob
    val edge = when {
        entry.isMarked -> palette.good
        entry.isClash -> palette.alert.copy(alpha = 0.6f)
        else -> Color.Transparent
    }
    val stripe = if (hasRing) Modifier else Modifier.drawBehind {
        drawRect(ink, size = size.copy(width = 3.5.dp.toPx()))
    }
    // A narrow block keeps its width for the words, so that none is broken in the middle.
    val saved = if (isTight) 3.dp else 0.dp
    val box = Modifier
        .alpha(if (entry.isOver) 0.62f else 1f)
        .clip(corner)
        .background(palette.page)
        .background(ink.copy(alpha = palette.tint))
        .then(stripe)
        .border(if (entry.isMarked) 2.dp else 1.dp, edge, corner)
        .padding(start = (if (hasRing) 9.dp else 11.dp) - saved, end = 6.dp - saved)
    val tagged = modifier.testTag("fam.block")
    val label = entry.label
    // A child's larger words would be broken in the middle in a narrow block.
    val density = LocalDensity.current
    val usual = if (isTight) Density(density.density, density.fontScale / LocalFamView.current.scale) else density
    val words = @Composable { inside: Modifier ->
        CompositionLocalProvider(LocalDensity provides usual) { Words(entry, shape, isTight, isNarrow, inside) }
    }
    if (entry.onClick != null) {
        val spoken = Modifier.semantics { contentDescription = label }
        Box(tagged.clip(corner).clickable(role = Role.Button, onClick = entry.onClick).then(spoken).then(box)) {
            words(Modifier.clearAndSetSemantics {})
        }
    } else {
        Box(tagged.clearAndSetSemantics { contentDescription = label }.then(box)) {
            words(Modifier)
        }
    }
}

@Composable
private fun Words(
    entry: FamHourEntry, shape: BlockShape, isTight: Boolean, isNarrow: Boolean, modifier: Modifier,
) {
    val palette = LocalFamPalette.current
    val isQuiet = shape == BlockShape.Shelf && entry.isDone
    val ink = if (isQuiet) palette.inkMuted else palette.ink
    val type = if (isTight) FamType.Small else FamType.Strong
    val strong = FamType.Strong.weight
    val time = @Composable {
        if (entry.time != null && !isTight) {
            FamText(entry.time, FamType.Small, colour = palette.inkMuted, maxLines = 1, isNumbers = true)
        }
    }
    when (shape) {
        BlockShape.Full -> Column(modifier.fillMaxSize().padding(top = 5.dp, bottom = FamSpace.tight)) {
            FamText(entry.title, type, Modifier.weight(1f, fill = false), colour = ink, weight = strong)
            time()
        }
        BlockShape.Line -> Row(
            modifier.fillMaxSize(), horizontalArrangement = Arrangement.spacedBy(7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FamText(
                entry.title, type, Modifier.weight(1f, fill = false), colour = ink, weight = strong, maxLines = 1,
            )
            if (!isNarrow) time()
        }
        BlockShape.Shelf -> Row(
            modifier.heightIn(min = 30.dp * unit).padding(vertical = FamSpace.tight),
            horizontalArrangement = Arrangement.spacedBy(if (isTight) FamSpace.tight else 7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (entry.isJob) {
                val ring = entry.colour.ink(palette)
                Box(
                    Modifier.size(if (isTight) 10.dp else 13.dp)
                        .background(if (entry.isDone) ring else Color.Transparent, CircleShape)
                        .border(1.5.dp, ring, CircleShape),
                )
            }
            Column(Modifier.weight(1f)) {
                FamText(entry.title, type, colour = ink, weight = strong, isStruck = isQuiet)
                if (isNarrow) time()
            }
            if (!isNarrow) time()
        }
    }
}
