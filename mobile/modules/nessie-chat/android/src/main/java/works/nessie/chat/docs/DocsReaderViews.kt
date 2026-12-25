package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import works.nessie.ui.*

/** Where a tap in a document goes. */
internal sealed interface DocsDestination {
    data class Address(val path: String) : DocsDestination
    data class CreatePage(val title: String) : DocsDestination
    data class External(val href: String) : DocsDestination
}

internal object DocsLinks {
    /** The address of a document, wherever it is opened from. */
    fun address(page: String): String = "/knowledge-base/pages/${segment(page)}"

    /** The token a stored link carries, when it is one a person may follow. */
    fun target(href: String): String? {
        if (!DocsHTMLReader.isAllowedLink(href)) return null
        val colon = href.indexOf(':')
        val addressed = colon > 0 && href.take(colon).all { it.isLetterOrDigit() || it in "+-." }
        return when {
            addressed -> href
            href.startsWith("/") -> "address:$href"
            else -> null
        }
    }

    /** What a tapped link asks for. */
    fun destination(target: String): DocsDestination = when {
        target.startsWith("address:") -> DocsDestination.Address(target.removePrefix("address:"))
        target.startsWith("page:") -> DocsDestination.Address(address(target.removePrefix("page:")))
        target.startsWith("create:") -> DocsDestination.CreatePage(target.removePrefix("create:"))
        else -> DocsDestination.External(target)
    }
}

private val roles = listOf(
    NessieTextRole.Title, NessieTextRole.Title, NessieTextRole.Heading, NessieTextRole.BodyStrong,
    NessieTextRole.BodyStrong, NessieTextRole.BodyStrong,
)

private fun Set<DocsMark>.has(mark: DocsMark) = mark in this

private fun DocsInline.richRun(): NessieRichRun = when (this) {
    is DocsInline.Text -> NessieRichRun(
        words, bold = marks.has(DocsMark.Bold), italic = marks.has(DocsMark.Italic), code = marks.has(DocsMark.Code),
        strike = marks.has(DocsMark.Strike), underline = marks.has(DocsMark.Underline),
    )
    is DocsInline.Link -> NessieRichRun(
        words, bold = marks.has(DocsMark.Bold), italic = marks.has(DocsMark.Italic), code = marks.has(DocsMark.Code),
        strike = marks.has(DocsMark.Strike), target = DocsLinks.target(href), underline = true,
    )
    is DocsInline.Wikilink ->
        NessieRichRun(title, target = if (pageID.isEmpty()) "create:$title" else "page:$pageID", underline = true)
    is DocsInline.Mention -> NessieRichRun(text, isHighlighted = true)
    DocsInline.LineBreak -> NessieRichRun("\n")
}

/**
 * One line of running text with its styles, links and page links. While a document is read with its notes, a line
 * also shows the notes in it and takes new ones.
 */
@Composable
internal fun DocsLine(
    items: List<DocsInline>, role: NessieTextRole, path: List<Int>, heading: Boolean = false,
    open: (DocsDestination) -> Unit,
) {
    val runs = remember(items) { items.map { it.richRun() } }
    val notes = LocalDocsNotes.current
    val marks = notes?.marks?.get(path).orEmpty()
    val add = notes?.add
    if (notes != null && items.isNotEmpty() && (add != null || marks.isNotEmpty())) {
        NessieAnnotatedText(
            runs, marks, onOpen = notes.open, onLink = { open(DocsLinks.destination(it)) }, role = role,
            isHeading = heading,
            selectionAction = add?.let { note -> NessieSelectionAction(notes.addLabel) { note(path, it) } },
        )
        return
    }
    NessieRichText(
        runs, Modifier.fillMaxWidth(), role = role, isHeading = heading, selectable = true,
        onLink = { open(DocsLinks.destination(it)) },
    )
}

/** The body of a document as it is read: one view per block. [path] is where they stand, as `docsLines` counts it. */
@Composable
internal fun DocsBlocks(
    session: PageSession, blocks: List<DocsBlock>, path: List<Int> = emptyList(), open: (DocsDestination) -> Unit,
) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        blocks.forEachIndexed { index, block -> DocsBlockView(session, block, path = path + index, open = open) }
    }
}

/** `emphasised` draws a paragraph as a heading stands out: a table's header row. */
@Composable
internal fun DocsBlockView(
    session: PageSession, block: DocsBlock, emphasised: Boolean = false, path: List<Int> = emptyList(),
    open: (DocsDestination) -> Unit,
) {
    when (block) {
        is DocsBlock.Paragraph -> {
            val role = if (emphasised) NessieTextRole.BodyStrong else NessieTextRole.Body
            DocsLine(block.items, role, path, open = open)
        }
        is DocsBlock.Heading -> {
            val role = roles[block.level.coerceIn(1, 6) - 1]
            DocsLine(block.items, role, path, heading = true, open = open)
        }
        is DocsBlock.Quote -> NessieInset(Modifier.fillMaxWidth()) {
            DocsBlocks(session, block.blocks, path, open)
        }
        is DocsBlock.ListBlock -> DocsList(session, block, path, open)
        is DocsBlock.Code -> Column(
            Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
        ) {
            if (block.language.isNotEmpty()) {
                NessieText(block.language, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
            }
            NessieCodeBlock(block.text, wraps = false)
        }
        is DocsBlock.Table -> DocsTable(session, block.rows, path, open)
        is DocsBlock.Image -> DocsPicture(session, block.source, block.alternate)
        DocsBlock.Rule -> NessieDivider(Modifier.fillMaxWidth())
        is DocsBlock.Embed -> DocsEmbed(session, block.id, open)
        is DocsBlock.Unsupported -> NessieInset(Modifier.fillMaxWidth()) {
            NessieText(block.text, color = NessieColorRole.InkMuted, selectable = true)
        }
    }
}

@Composable
private fun DocsList(
    session: PageSession, block: DocsBlock.ListBlock, path: List<Int>, open: (DocsDestination) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        block.items.forEachIndexed { index, item ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                val checked = item.checked
                if (checked != null) {
                    NessieIcon(
                        if (checked) NessieIconName.CheckboxOn else NessieIconName.CheckboxOff,
                        Modifier.padding(top = NessieSpace.s2),
                        color = if (checked) NessieColorRole.Accent else NessieColorRole.InkSubtle,
                    )
                } else {
                    NessieText(
                        if (block.ordered) "${block.start + index}." else "•",
                        Modifier.widthIn(min = NessieSpace.s24).padding(top = NessieSpace.s2),
                        color = NessieColorRole.InkMuted,
                        textAlign = if (block.ordered) TextAlign.End else TextAlign.Start,
                    )
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
                    item.blocks.forEachIndexed { place, nested ->
                        DocsBlockView(session, nested, path = path + index + place, open = open)
                    }
                }
            }
        }
    }
}

@Composable
private fun DocsTable(
    session: PageSession, rows: List<List<DocsTableCell>>, path: List<Int>, open: (DocsDestination) -> Unit,
) {
    val palette = LocalNessiePalette.current
    NessieSection(Modifier.horizontalScroll(rememberScrollState())) {
        rows.forEachIndexed { number, row ->
            Row(Modifier.height(IntrinsicSize.Min)) {
                row.forEachIndexed { index, cell ->
                    if (index > 0) {
                        Box(Modifier.width(NessieSize.borderWidth).fillMaxHeight().background(palette.divider))
                    }
                    DocsTableCellView(session, cell, path + number + index, open)
                }
            }
        }
    }
}

@Composable
private fun DocsTableCellView(
    session: PageSession, cell: DocsTableCell, path: List<Int>, open: (DocsDestination) -> Unit,
) {
    val palette = LocalNessiePalette.current
    Column(
        Modifier.widthIn(min = NessieSize.touchTarget * 2, max = NessieSize.readableWidth / 2)
            .background(if (cell.header) palette.surfaceRaised else Color.Transparent)
            .padding(horizontal = NessieSpace.s12, vertical = NessieSpace.s8),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
    ) {
        cell.blocks.forEachIndexed { index, block ->
            DocsBlockView(session, block, emphasised = cell.header, path = path + index, open = open)
        }
    }
}
