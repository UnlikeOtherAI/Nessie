package works.nessie.chat

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.IdentityHashMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** The least and the most a column of a table is wide. */
private val officeLeast = NessieSize.touchTarget * 2
private val officeMost = NessieSize.readableWidth / 2

/** One thing the list draws: a paragraph, a picture, a slide, a row, a title or a rule. */
private sealed interface OfficeLine {
    /** Whether it stands off from what is above it. */
    val spaced: Boolean

    data class Rule(override val spaced: Boolean) : OfficeLine

    data class Title(val text: String, override val spaced: Boolean) : OfficeLine

    data class Words(val paragraph: OfficeParagraph, override val spaced: Boolean) : OfficeLine

    data class Cells(
        val table: OfficeTable,
        val row: OfficeRow,
        val first: Boolean,
        override val spaced: Boolean,
    ) : OfficeLine

    data class Shot(val picture: OfficeBlock.Picture, override val spaced: Boolean) : OfficeLine

    data class Board(val slide: OfficeSlide, val number: Int, override val spaced: Boolean) : OfficeLine
}

/**
 * The list of a document, and how many slides it has. A table becomes its rows, so that a long one is drawn as
 * it is scrolled to.
 */
private fun officeLines(document: OfficePreview): Pair<List<OfficeLine>, Int> {
    val lines = mutableListOf<OfficeLine>()
    var slides = 0
    var after = false
    for (section in document.sections) {
        val deck = section.blocks.all { it is OfficeBlock.Slide }
        if (after && !deck) lines += OfficeLine.Rule(spaced = true)
        section.title?.takeIf { it.isNotEmpty() }?.let { lines += OfficeLine.Title(it, spaced = true) }
        for (block in section.blocks) {
            when (block) {
                is OfficeBlock.Text -> lines += OfficeLine.Words(block.paragraph, spaced = true)
                is OfficeBlock.Picture -> lines += OfficeLine.Shot(block, spaced = true)
                is OfficeBlock.Slide -> {
                    slides += 1
                    lines += OfficeLine.Board(block.slide, slides, spaced = true)
                }
                is OfficeBlock.Grid -> {
                    block.table.rows.forEachIndexed { index, row ->
                        lines += OfficeLine.Cells(block.table, row, index == 0, spaced = index == 0)
                    }
                    if (block.table.rows.isNotEmpty()) lines += OfficeLine.Rule(spaced = false)
                }
            }
        }
        after = true
    }
    return lines to slides
}

/**
 * The width of each column, from the longest line its cells hold: a table is as wide as it needs to be, and
 * scrolls sideways past the view.
 */
private fun officeWidths(table: OfficeTable, view: Dp): List<Dp> {
    val needs = mutableListOf<Dp>()
    val alone = mutableListOf<Dp>()
    fun widen(column: Int, span: Int, need: Dp) {
        while (alone.size < column + span) {
            needs += NessieSpace.s0
            alone += NessieSpace.s0
        }
        repeat(span) { at ->
            needs[column + at] = maxOf(needs[column + at], if (span > 1) need / span else need)
            if (span == 1) alone[column + at] = officeLeast
        }
    }
    for (row in table.rows) {
        var column = 0
        for (cell in row.cells) {
            widen(column, cell.span, officeNeed(cell))
            column += cell.span
        }
    }
    // Up to three columns share the view between them; more keep their own width, and the table scrolls.
    val share = if (needs.isEmpty()) view else maxOf(officeLeast, view / needs.size)
    val full = if (needs.size in 1..3) share else NessieSpace.s0
    return needs.mapIndexed { index, need ->
        // A column that only merged cells cross takes the width they ask for; one with a cell of its own is readable.
        val least = if (alone[index] > NessieSpace.s0) officeLeast else NessieSpace.s0
        maxOf(need, alone[index], full).coerceIn(least, maxOf(officeMost, share))
    }
}

/** How wide a cell's text asks to be: its longest line at about eight paces a letter, with the cell's padding. */
private fun officeNeed(cell: OfficeCell): Dp {
    var longest = 0
    for (block in cell.blocks) {
        if (block is OfficeBlock.Text) {
            val lines = block.paragraph.runs.joinToString("") { it.text }.split('\n')
            longest = maxOf(longest, lines.maxOfOrNull { it.length } ?: 0)
        }
    }
    return NessieSpace.s8 * (longest + 2) + NessieSpace.s12 * 2
}

private fun officeNumber(number: String) =
    OfficeCell(listOf(OfficeBlock.Text(OfficeParagraph(listOf(OfficeRun(number))))), header = true)

private fun officeHex(argb: Int) = "%06X".format(argb and 0xFFFFFF)

/** A document's picture, decoded no larger than an edge a preview can show. Null when the phone cannot read it. */
internal fun officePicture(bytes: ByteArray): ImageBitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    val options = BitmapFactory.Options().apply {
        inSampleSize = officePictureSample(bounds.outWidth, bounds.outHeight)
    }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)?.asImageBitmap()
}

/** What the list draws, with what the rows of one table share: their column widths and their sideways scroll. */
private class OfficePage(val lines: List<OfficeLine>, private val view: Dp) {
    // By identity: a table's own hash reads every cell of it, and each of its rows asks.
    private val widths = IdentityHashMap<OfficeTable, List<Dp>>()
    private val states = IdentityHashMap<OfficeTable, ScrollState>()

    fun columns(table: OfficeTable): List<Dp> = widths.getOrPut(table) { officeWidths(table, view) }

    fun scroll(table: OfficeTable): ScrollState = states.getOrPut(table) { ScrollState(0) }
}

/**
 * A document drawn as it is: paragraphs, tables, pictures and slides, listed as it is scrolled, and its charts.
 * It is the one scroll of its sheet.
 */
@Composable
internal fun OfficePreviewView(
    document: OfficePreview, session: PageSession, name: String, modifier: Modifier = Modifier,
) {
    val palette = LocalNessiePalette.current
    val paper = remember(palette) { OfficePaper(palette.ink, officeHex(palette.surface.toArgb())) }
    val plan = remember(document) { officeLines(document) }
    BoxWithConstraints(modifier, contentAlignment = Alignment.TopCenter) {
        val view = if (constraints.hasBoundedWidth) maxWidth else NessieSize.readableWidth
        val page = remember(plan, view) { OfficePage(plan.first, view) }
        LazyColumn(
            Modifier.widthIn(max = NessieSize.readableWidth).fillMaxWidth().fillMaxHeight(),
            contentPadding = PaddingValues(bottom = NessieSpace.s16),
        ) {
            itemsIndexed(page.lines, key = { index, _ -> index }) { _, line ->
                OfficeLineView(line, page, plan.second, paper, session)
            }
            itemsIndexed(document.charts, key = { index, _ -> "chart$index" }) { _, chart ->
                OfficeChartView(chart, name)
            }
        }
    }
}

@Composable
private fun OfficeLineView(line: OfficeLine, page: OfficePage, slides: Int, paper: OfficePaper, session: PageSession) {
    Box(Modifier.fillMaxWidth().padding(top = if (line.spaced) NessieSpace.s16 else NessieSpace.s0)) {
        when (line) {
            is OfficeLine.Rule -> NessieDivider()
            is OfficeLine.Title -> {
                NessieText(line.text, Modifier.fillMaxWidth(), role = NessieTextRole.Heading, isHeading = true)
            }
            is OfficeLine.Words -> {
                OfficeParagraphView(line.paragraph, paper, NessieTextRole.Body, Modifier.fillMaxWidth())
            }
            is OfficeLine.Cells -> {
                val table = line.table
                val label = when {
                    table.kind == OfficeTableKind.Sheet -> {
                        line.row.number?.takeIf { it.isNotBlank() }
                            ?.let { session.docs("sheet.row", "row" to it) }
                    }
                    line.first -> session.docs("style.table")
                    else -> null
                }
                OfficeCellsView(line.row, page.columns(table), table.kind, paper, session, page.scroll(table), label)
            }
            is OfficeLine.Shot -> OfficeShotView(line.picture, session, Modifier.fillMaxWidth())
            is OfficeLine.Board -> {
                val said = session.copy("Slide %1\$lld of %2\$lld", line.number, slides)
                OfficeBoardView(line.slide, said, session, Modifier.fillMaxWidth())
            }
        }
    }
}

/** One block of a document, as wide as it is given. */
@Composable
internal fun OfficeBlockView(block: OfficeBlock, paper: OfficePaper, session: PageSession, role: NessieTextRole) {
    when (block) {
        is OfficeBlock.Text -> OfficeParagraphView(block.paragraph, paper, role, Modifier.fillMaxWidth())
        is OfficeBlock.Picture -> OfficeShotView(block, session, Modifier.fillMaxWidth())
        is OfficeBlock.Grid -> OfficeGridInlineView(block.table, paper, session)
        is OfficeBlock.Slide -> Unit
    }
}

/** Blocks one under another: what a cell or a shape holds. */
@Composable
internal fun OfficeStackView(
    blocks: List<OfficeBlock>, paper: OfficePaper, session: PageSession, modifier: Modifier = Modifier,
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        for (block in blocks) OfficeBlockView(block, paper, session, NessieTextRole.Body)
    }
}

/** A paragraph with its heading, its bullet and the styles of its runs. */
@Composable
internal fun OfficeParagraphView(
    paragraph: OfficeParagraph, paper: OfficePaper, role: NessieTextRole, modifier: Modifier = Modifier,
) {
    val part = when (paragraph.heading) {
        1 -> NessieTextRole.Title
        2 -> NessieTextRole.Heading
        3 -> NessieTextRole.BodyStrong
        else -> role
    }
    if (!paragraph.bullet) {
        OfficeWords(paragraph, paper, part, modifier.fillMaxWidth())
        return
    }
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        NessieText(
            "•",
            Modifier.widthIn(min = NessieSpace.s24),
            role = part,
            color = NessieColorRole.InkMuted,
            tint = paper.takeIf { !paper.themed }?.ink ?: Color.Unspecified,
            textAlign = TextAlign.End,
        )
        OfficeWords(paragraph, paper, part, Modifier.weight(1f))
    }
}

/**
 * Running text through the design system when that can say it all. A run with a colour or a size of its own,
 * and any text on a slide, is drawn from the role's own style with what the file says.
 */
@Composable
private fun OfficeWords(
    paragraph: OfficeParagraph, paper: OfficePaper, role: NessieTextRole, modifier: Modifier = Modifier,
) {
    val isHeading = paragraph.heading > 0
    val align = when (paragraph.alignment) {
        // Every language the app speaks reads from the left, so start and end are the document's left and right.
        OfficeAlignment.Left -> TextAlign.Start
        OfficeAlignment.Center -> TextAlign.Center
        OfficeAlignment.Right -> TextAlign.End
        OfficeAlignment.Justify -> TextAlign.Justify
    }
    // Compose text has no tab stops: four spaces stand where the document has a tab.
    val runs = remember(paragraph) { paragraph.runs.map { it.copy(text = it.text.replace("\t", "    ")) } }
    val plain = paper.themed && runs.all { it.colour == null && it.size == null }
    if (plain) {
        NessieRichText(
            runs.map {
                NessieRichRun(it.text, bold = it.bold, italic = it.italic, underline = it.underline, strike = it.strike)
            },
            modifier, role = role, isHeading = isHeading, selectable = true, alignment = align, onLink = {},
        )
        return
    }
    // The file's sizes are points, which a stylesheet counts as four thirds of a pixel. The largest run sets the line.
    val largest = runs.maxOfOrNull { it.size ?: 0 } ?: 0
    val grown = maxOf(1f, largest * 4f / (role.size * 3f))
    val text = remember(runs, paper) {
        buildAnnotatedString { for (run in runs) withStyle(officeSpan(run, paper)) { append(run.text) } }
    }
    val style = role.style.copy(
        color = paper.ink,
        textAlign = align,
        fontSize = (role.size * grown).sp,
        lineHeight = (role.lineHeight * grown).sp,
    )
    SelectionContainer(modifier.semantics { if (isHeading) heading() }) { BasicText(text, style = style) }
}

private fun officeSpan(run: OfficeRun, paper: OfficePaper): SpanStyle = SpanStyle(
    color = run.colour?.let { paper.colour(it) } ?: Color.Unspecified,
    fontSize = run.size?.let { (it * 4f / 3f).sp } ?: TextUnit.Unspecified,
    fontWeight = if (run.bold) FontWeight.Bold else null,
    fontStyle = if (run.italic) FontStyle.Italic else null,
    textDecoration = when {
        run.underline && run.strike ->
            TextDecoration.combine(listOf(TextDecoration.Underline, TextDecoration.LineThrough))
        run.underline -> TextDecoration.Underline
        run.strike -> TextDecoration.LineThrough
        else -> null
    },
)

/** A row of a table: the workbook's own number where it has one, then the cells, with hairlines between them. */
@Composable
private fun OfficeCellsView(
    row: OfficeRow,
    widths: List<Dp>,
    kind: OfficeTableKind,
    paper: OfficePaper,
    session: PageSession,
    scroll: ScrollState?,
    label: String?,
) {
    val palette = LocalNessiePalette.current
    val cells = buildList<Pair<OfficeCell, Dp>> {
        row.number?.let { add(officeNumber(it) to maxOf(officeLeast / 2, officeNeed(officeNumber(it)))) }
        var column = 0
        for (cell in row.cells) {
            val covered = widths.drop(column).take(cell.span).fold(NessieSpace.s0) { total, width -> total + width }
            add(cell to if (cell.span > 1) maxOf(covered, officeLeast) else covered)
            column += cell.span
        }
    }
    Box(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { if (label != null) contentDescription = label }) {
        val sideways = if (scroll == null) Modifier else Modifier.horizontalScroll(scroll)
        // The row draws what is as tall as itself. A cell can hold a picture or a table, which are measured with
        // their parts, and those cannot say their height before they are laid out.
        val ruled = Modifier.drawBehind {
            var left = 0f
            cells.forEachIndexed { index, (cell, width) ->
                val across = width.toPx()
                if (cell.header) drawRect(palette.surfaceRaised, Offset(left, 0f), Size(across, size.height))
                if (index > 0) {
                    drawRect(palette.divider, Offset(left, 0f), Size(NessieSize.borderWidth.toPx(), size.height))
                }
                left += across
            }
        }
        Row(Modifier.then(sideways).then(ruled)) {
            cells.forEachIndexed { index, (cell, width) ->
                OfficeCellView(cell, width, kind, paper, session, quiet = row.number != null && index == 0)
            }
        }
    }
}

@Composable
private fun OfficeCellView(
    cell: OfficeCell, width: Dp, kind: OfficeTableKind, paper: OfficePaper, session: PageSession, quiet: Boolean,
) {
    val role = if (kind == OfficeTableKind.Sheet) NessieTextRole.Label else NessieTextRole.Body
    // The row already says its number to someone who cannot see it, so the number cell says nothing more.
    val spoken = if (quiet) Modifier.clearAndSetSemantics { } else Modifier
    Column(
        Modifier.width(width).padding(horizontal = NessieSpace.s12, vertical = NessieSpace.s8).then(spoken),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
    ) {
        for (block in cell.blocks) OfficeBlockView(block, paper, session, role)
    }
}

/** A table whole, where it sits inside one block. A table of the document itself is listed row by row instead. */
@Composable
private fun OfficeGridInlineView(
    table: OfficeTable, paper: OfficePaper, session: PageSession, modifier: Modifier = Modifier,
) {
    BoxWithConstraints(modifier.fillMaxWidth()) {
        val view = if (constraints.hasBoundedWidth) maxWidth else NessieSize.readableWidth
        val widths = remember(table, view) { officeWidths(table, view) }
        Column(Modifier.fillMaxWidth()) {
            table.rows.forEachIndexed { index, row ->
                if (index > 0) NessieDivider()
                val label = session.docs("style.table").takeIf { index == 0 }
                OfficeCellsView(row, widths, table.kind, paper, session, null, label)
            }
            if (table.rows.isNotEmpty()) NessieDivider()
        }
    }
}

/**
 * A picture of the document at its own size and no wider than the view or, when [fitted], filling what it is given.
 */
@Composable
internal fun OfficeShotView(
    picture: OfficeBlock.Picture, session: PageSession, modifier: Modifier = Modifier, fitted: Boolean = false,
) {
    val image = picture.image
    val decoded by produceState<Result<ImageBitmap?>?>(null, image) {
        value = withContext(Dispatchers.IO) { runCatching { officePicture(image.bytes) } }
    }
    val state = decoded
    if (state != null && state.getOrNull() == null) {
        NessieNotice(session.docs("picture.notShown"), modifier)
        return
    }
    // Drawn plainly: a picture that zooms under a finger would hold the scroll of the document it is in.
    val label = picture.description ?: session.copy("Image")
    val shown = state?.getOrNull()
    val drawn = @Composable { place: Modifier ->
        Box(place, contentAlignment = Alignment.Center) {
            if (shown == null) NessieSpinner(label = session.copy("Loading…"))
            else Image(shown, label, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
        }
    }
    if (fitted) {
        drawn(modifier)
        return
    }
    BoxWithConstraints(modifier, contentAlignment = Alignment.CenterStart) {
        val width = if (constraints.hasBoundedWidth) maxWidth else image.width.dp
        var across = minOf(image.width.dp, width)
        var down = across * image.height / image.width
        val most = NessieSize.readableWidth * 3 / 2
        if (down > most) {
            across = most * image.width / image.height
            down = most
        }
        drawn(Modifier.width(across).height(down))
    }
}

@Composable
private fun OfficeChartView(chart: OfficeChart, name: String) {
    val title = chart.title.ifBlank { name }
    Column(Modifier.padding(top = NessieSpace.s16), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        NessieText(title, role = NessieTextRole.Label)
        NessieSeriesChart(title, chart.categories, chart.series)
    }
}
