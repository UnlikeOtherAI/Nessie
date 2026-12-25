package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.PlatformTextStyle
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.BaselineShift
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextMotion
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp
import kotlin.math.ceil

/** Words that lead somewhere, and where in their box they stand. */
internal class DrawnLink(val action: String, val words: String, val frame: Rect)

/** Words set in lines no wider than their box. Letters are set larger than they are drawn, for finer measures. */
internal class DrawnLines(private val runs: List<DrawnRun>, private val words: TextLayoutResult) {
    val height get() = words.size.height / DETAIL
    val width get() = words.size.width / DETAIL
    val baseline get() = words.firstBaseline / DETAIL

    private val ranges: List<IntRange> = run {
        var start = 0
        runs.map { run -> (start until start + run.text.length).also { start += run.text.length } }
    }

    /** Draws the words from [origin] in the scope's own units. */
    fun draw(scope: DrawScope, origin: Offset) = with(scope) {
        withTransform({
            translate(origin.x, origin.y)
            scale(1 / DETAIL, 1 / DETAIL, Offset.Zero)
        }) { drawText(words) }
    }

    /** The link under a point of the box. */
    fun action(point: Offset): String? = links(slack = 4f).firstOrNull { it.frame.contains(point) }?.action

    /** Every link with its words and the lines it stands in, one entry for each line. */
    fun links(slack: Float = 0f): List<DrawnLink> = runs.flatMapIndexed { index, run ->
        val action = run.action ?: return@flatMapIndexed emptyList()
        // Words that were cut off have no place.
        val last = minOf(ranges[index].last, words.layoutInput.text.length - 1)
        (ranges[index].first..last).groupBy { words.getLineForOffset(it) }.map { (line, letters) ->
            val boxes = letters.map { words.getBoundingBox(it) }
            DrawnLink(
                action, run.text,
                Rect(
                    boxes.minOf { it.left } / DETAIL - slack, words.getLineTop(line) / DETAIL,
                    boxes.maxOf { it.right } / DETAIL + slack, words.getLineBottom(line) / DETAIL,
                ),
            )
        }
    }

    companion object {
        /** How many steps one unit of the page has when words are measured. */
        const val DETAIL = 4f
    }
}

/** Sets and measures words with the system's own letters. */
internal class DrawnTextRuler(
    private val measurer: TextMeasurer, private val pictures: Map<String, Size>,
) : DrawnRuler {
    override fun words(box: DrawnBox, width: Float?): DrawnMeasure {
        val lines = set(box, width) ?: return DrawnMeasure(Size.Zero, 0f)
        return DrawnMeasure(Size(lines.width, lines.height), lines.baseline)
    }

    override fun longestWord(box: DrawnBox): Float = natural(box)?.let {
        ceil(it.multiParagraph.minIntrinsicWidth) / DrawnLines.DETAIL
    } ?: 0f

    override fun picture(key: String): Size? = pictures[key]

    private fun natural(box: DrawnBox): TextLayoutResult? {
        val runs = runsOf(box)
        return if (runs.isEmpty()) null else measure(box, runs, Constraints())
    }

    /** Null for a box without a letter. */
    fun set(box: DrawnBox, width: Float?): DrawnLines? {
        val runs = runsOf(box)
        if (runs.isEmpty()) return null
        if (width == null) return DrawnLines(runs, measure(box, runs, Constraints()))
        val room = ceil(width * DrawnLines.DETAIL).toInt().coerceIn(1, WIDEST)
        // One line runs past the end of its box unless it is to be cut.
        val wide = if (box.single && !box.cut) maxOf(room, measure(box, runs, Constraints()).size.width) else room
        return DrawnLines(runs, measure(box, runs, Constraints(minWidth = wide, maxWidth = wide)))
    }

    /** A line feed at the end starts no line of its own. */
    private fun runsOf(box: DrawnBox): List<DrawnRun> {
        val runs = box.runs.orEmpty().filter { it.text.isNotEmpty() }
        val last = runs.lastOrNull() ?: return emptyList()
        val text = last.text.removeSuffix("\n")
        return if (text.isEmpty()) runs.dropLast(1) else runs.dropLast(1) + last.copy(text = text)
    }

    private fun measure(box: DrawnBox, runs: List<DrawnRun>, room: Constraints): TextLayoutResult {
        val text = AnnotatedString.Builder().apply {
            runs.forEach { run ->
                pushStyle(run.look())
                append(run.text)
                pop()
            }
        }.toAnnotatedString()
        val style = TextStyle(
            fontSize = runs.first().size.coerceAtLeast(1f).sp,
            textAlign = when (box.words) {
                DrawnWords.Start -> TextAlign.Start
                DrawnWords.Center -> TextAlign.Center
                DrawnWords.End -> TextAlign.End
            },
            textDirection = TextDirection.Content,
            lineHeight = box.line?.sp ?: TextUnit.Unspecified,
            platformStyle = PlatformTextStyle(includeFontPadding = false),
            lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
            // Letters keep their measures at every zoom.
            textMotion = TextMotion.Animated,
        )
        return measurer.measure(
            text, style, if (box.single && box.cut) TextOverflow.Ellipsis else TextOverflow.Visible,
            softWrap = !box.single, maxLines = if (box.single && box.cut) 1 else Int.MAX_VALUE, constraints = room,
            density = Density(DrawnLines.DETAIL, 1f),
        )
    }

    private companion object {
        /** As wide as the platform sets a line. */
        const val WIDEST = 60_000
    }
}

private fun DrawnRun.look(): SpanStyle {
    val lines = listOfNotNull(
        TextDecoration.Underline.takeIf { underline }, TextDecoration.LineThrough.takeIf { strike })
    val letters = size.coerceAtLeast(1f)
    return SpanStyle(
        color = VectorColors.read(color) ?: Color.Black,
        fontSize = letters.sp,
        fontWeight = FontWeight((weight ?: 400f).toInt().coerceIn(1, 1000)),
        fontStyle = if (italic) FontStyle.Italic else FontStyle.Normal,
        fontFamily = when (family) {
            DrawnFamily.Mono -> FontFamily.Monospace
            DrawnFamily.Serif -> FontFamily.Serif
            null -> FontFamily.SansSerif
        },
        letterSpacing = spacing?.sp ?: TextUnit.Unspecified,
        // The shift is a part of how far the letters rise, which is close to their size.
        baselineShift = rise?.let { BaselineShift(it / (letters * 0.93f)) },
        background = fill?.let { VectorColors.read(it) } ?: Color.Unspecified,
        textDecoration = if (lines.isEmpty()) null else TextDecoration.combine(lines),
    )
}
