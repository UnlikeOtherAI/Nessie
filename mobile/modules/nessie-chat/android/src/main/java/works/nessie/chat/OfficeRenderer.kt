package works.nessie.chat

import works.nessie.ui.NessieChartSeries
import works.nessie.ui.NessieChartTone

/** What a slide's tree holds; everything else in it is bookkeeping. */
internal val officeDrawn = setOf("sp", "pic", "graphicFrame", "grpSp", "cxnSp")

/** Whether the document hides a shape. */
internal fun officeHidden(shape: OfficeNode): Boolean =
    shape.children.firstOrNull { it.name.startsWith("nv") }?.child("cNvPr")?.get("hidden") in setOf("1", "true")

/**
 * Reads a document into values. Text can only ever be text here, and positions and sizes are numbers: nothing is
 * built that another engine could take as markup.
 */
internal class OfficeRenderer(
    internal val archive: OfficePackage,
    private val picture: (ByteArray) -> OfficeImage?,
) {
    private val sections = mutableListOf<OfficeSection>()
    private val charts = mutableListOf<OfficeChart>()
    internal val colors = Regex("[0-9A-Fa-f]{6}")
    internal var relations = emptyMap<String, String>()
    private val budget = OfficeBudget()
    private var visible = false

    fun render(kind: PreviewKind): OfficePreview {
        when (kind) {
            PreviewKind.Word -> textDocument()
            PreviewKind.Slides -> officeSlides()
            PreviewKind.Workbook -> workbook()
            else -> error("Unsupported document")
        }
        require(visible)
        return OfficePreview(sections.toList(), charts.toList())
    }

    /** Reads one part with its own relationships, so that a header, a drawing or a slide finds what it refers to. */
    internal inline fun inside(path: String, draw: () -> Unit) {
        val before = relations
        relations = archive.assets(path)
        draw()
        relations = before
    }

    /** Counts what there is to draw. A document with more than a preview holds is not read at all. */
    internal fun count(things: Int = 1) = budget.thing(things)

    /** Counts text the same way, and says the document showed something when the text is not blank. */
    private fun read(value: String) {
        if (budget.text(value)) seen()
    }

    /** Says that the document showed something. One that shows nothing is not a document this can read. */
    internal fun seen() {
        visible = true
    }

    /** A picture of the package where a picture may be: inside a `media` folder, and within every limit. */
    internal fun shot(path: String): OfficeImage? =
        path.takeIf { "/media/" in it }?.let { archive.media(it) }?.let(picture)

    /** Adds a slide, in the order the deck lists them, blank ones too. */
    internal fun deck(slide: OfficeSlide) {
        count()
        sections += OfficeSection(null, listOf(OfficeBlock.Slide(slide)))
    }

    /** What a shape says, in its order. A slide asks this of each shape it places. */
    internal fun shapeText(shape: OfficeNode): List<OfficeBlock> = Flow().also { it.walk(shape) }.gathered

    private fun collect(root: OfficeNode, title: String?) {
        val flow = Flow()
        flow.walk(root)
        if (flow.gathered.isNotEmpty() || !title.isNullOrBlank()) sections += OfficeSection(title, flow.gathered)
    }

    /** One text part of its own, such as a header or a footer. */
    private fun part(path: String) = inside(path) { collect(requireNotNull(archive.xml(path)), null) }

    /** The blocks gathered in one place: a part, a cell, or the text of a shape. */
    private inner class Flow {
        val gathered = mutableListOf<OfficeBlock>()
        private var open: MutableList<OfficeRun>? = null
        private var spec = OfficeParagraph(emptyList())
        private var marks = OfficeRun("")

        /** The description the document gives the picture that comes next, when it gives one. */
        private var label: String? = null

        fun walk(node: OfficeNode) {
            if (node.name in officeDrawn && officeHidden(node)) return
            when (node.name) {
                "del", "moveFrom", "fallback", "Fallback", "instrText", "object", "pPr", "rPr" -> return
                "tbl" -> grid(node)
                "p" -> paragraph(node)
                "r" -> run(node)
                "t" -> word(node.content.toString())
                "tab" -> word("\t")
                "br", "cr" -> word("\n")
                "blip" -> blip(node, label)
                "chart" -> node["id"]?.let { relations[it] }?.takeIf { "/charts/" in it }?.let { chart(it) }
                "pic" -> node.nested("blip").forEach { blip(it, description(node)) }
                "drawing" -> drawing(node)
                "sp" -> {
                    val before = label
                    label = description(node)
                    try {
                        node.children.forEach { walk(it) }
                    } finally {
                        label = before
                    }
                }
                else -> node.children.forEach { walk(it) }
            }
        }

        private fun begin(paragraph: OfficeParagraph): MutableList<OfficeRun> {
            end()
            spec = paragraph
            return mutableListOf<OfficeRun>().also { open = it }
        }

        private fun end() {
            val runs = open ?: return
            open = null
            if (runs.isNotEmpty()) keep(OfficeBlock.Text(spec.copy(runs = runs.toList())))
        }

        private fun keep(block: OfficeBlock) {
            end()
            count()
            gathered += block
        }

        /** A word of running text in the style of its run. Text outside a paragraph opens one of its own. */
        private fun word(value: String) {
            if (value.isEmpty()) return
            val runs = open ?: begin(OfficeParagraph(emptyList()))
            runs += marks.copy(text = value)
            read(value)
        }

        private fun paragraph(node: OfficeNode) {
            val props = node.child("pPr")
            val style = props?.child("pStyle")?.get("val").orEmpty()
            begin(
                OfficeParagraph(
                    emptyList(),
                    heading = when (style) {
                        "Title", "Heading1" -> 1
                        "Heading2" -> 2
                        "Heading3" -> 3
                        else -> 0
                    },
                    bullet = props?.child("numPr") != null || props?.child("buChar") != null,
                    alignment = when (props?.child("jc")?.get("val") ?: props?.get("algn")) {
                        "center", "ctr" -> OfficeAlignment.Center
                        "right", "end", "r" -> OfficeAlignment.Right
                        "both", "just" -> OfficeAlignment.Justify
                        else -> OfficeAlignment.Left
                    },
                ),
            )
            node.children.forEach { walk(it) }
            end()
        }

        private fun run(node: OfficeNode) {
            val before = marks
            marks = node.child("rPr").styled()
            node.children.forEach { walk(it) }
            marks = before
        }

        /** Only a picture inside the package is shown. One linked from outside is never asked for. */
        private fun blip(node: OfficeNode, description: String?) {
            val id = node["embed"]
            val path = if (id == null) null else relations[id]
            val image = path?.let { shot(it) } ?: return
            keep(OfficeBlock.Picture(image, description))
            seen()
        }

        private fun drawing(node: OfficeNode) {
            val id = node["id"]
            val path = if (id == null) null else relations[id]
            if (path == null || "/drawings/" !in path) {
                node.children.forEach { walk(it) }
                return
            }
            val root = requireNotNull(archive.xml(path))
            inside(path) {
                root.nested("pic").forEach { walk(it) }
                root.nested("chart").forEach { walk(it) }
            }
        }

        private fun grid(node: OfficeNode) {
            val rows = node.children.filter { it.name == "tr" }.map { line ->
                count()
                OfficeRow(null, line.children.filter { it.name == "tc" }.map { cell(it) })
            }
            if (rows.isNotEmpty()) keep(OfficeBlock.Grid(OfficeTable(rows, OfficeTableKind.Document)))
        }

        private fun cell(node: OfficeNode): OfficeCell {
            count()
            val span = node.child("tcPr")?.child("gridSpan")?.get("val")?.toIntOrNull()?.takeIf { it in 1..64 } ?: 1
            val flow = Flow()
            node.children.forEach { flow.walk(it) }
            return OfficeCell(flow.gathered, span = span)
        }

        /** The values a chart cached, as the table that says the same as the chart drawn beside it. */
        private fun chart(path: String) {
            val root = archive.xml(path)?.child("chart") ?: return
            val series = root.nested("ser").take(32).toList()
            if (series.isEmpty()) return
            fun OfficeNode?.points(): Map<Int, String> = this?.nested("pt")?.mapNotNull { point ->
                val index = point["idx"]?.toIntOrNull() ?: return@mapNotNull null
                index to point.child("v")?.content?.toString().orEmpty()
            }?.toMap().orEmpty()
            val labels = series.map { (it.child("cat") ?: it.child("xVal")).points() }
            val values = series.map { (it.child("val") ?: it.child("yVal")).points() }
            val columns = series.mapIndexed { index, item ->
                item.child("tx").points().values.firstOrNull()
                    ?: item.child("tx")?.child("v")?.content?.toString() ?: (index + 1).toString()
            }
            val title = root.child("title")?.text().orEmpty()
            if (title.isNotBlank()) {
                read(title)
                keep(OfficeBlock.Text(OfficeParagraph(listOf(OfficeRun(title, bold = true)))))
            }
            val heads = listOf(plain("", header = true)) + columns.map { plain(it, header = true) }
            val rows = mutableListOf(OfficeRow(null, heads))
            val categories = mutableListOf<String>()
            val indexes = values.flatMap { it.keys }.distinct().sorted()
            for (index in indexes) {
                val label = labels.firstNotNullOfOrNull { it[index] } ?: (index + 1).toString()
                rows += OfficeRow(null, listOf(plain(label, header = true)) + values.map { plain(it[index].orEmpty()) })
                categories += label
            }
            keep(OfficeBlock.Grid(OfficeTable(rows, OfficeTableKind.Chart)))
            val drawn = values.mapIndexed { index, numbers ->
                val plotted = indexes.map { numbers[it]?.toDoubleOrNull()?.takeIf(Double::isFinite) }
                NessieChartSeries(columns[index], NessieChartTone.Series(index), plotted)
            }
            if (categories.isNotEmpty()) charts += OfficeChart(title, categories, drawn)
        }
    }

    /** A cell that holds one line of text, and nothing else. */
    private fun plain(value: String, header: Boolean = false): OfficeCell {
        read(value)
        val text = value.takeIf { it.isNotEmpty() }
            ?.let { OfficeBlock.Text(OfficeParagraph(listOf(OfficeRun(it)))) }
        return OfficeCell(listOfNotNull(text), header)
    }

    /** The text a document holds: its headers, then what it says, then its footers, each part where it is read. */
    private fun textDocument() {
        val path = "word/document.xml"
        inside(path) {
            val document = requireNotNull(archive.xml(path))
            fun margins(kind: String) {
                document.nested(kind + "Reference").mapNotNull { reference -> reference["id"]?.let { relations[it] } }
                    .filter { it.startsWith("word/" + kind) }.distinct().forEach { part(it) }
            }
            margins("header")
            collect(document, null)
            margins("footer")
        }
    }

    /** Every sheet of the workbook, each with its rows and then anything drawn on it. Only cached values are read. */
    private fun workbook() {
        val strings = archive.xml("xl/sharedStrings.xml")?.children.orEmpty().map { it.text() }
        val manifest = archive.xml("xl/workbook.xml")
        val formats = OfficeCellFormats(
            archive.xml("xl/styles.xml"),
            manifest?.child("workbookPr")?.get("date1904") in setOf("true", "1"),
        )
        val sheets = archive.ordered(manifest, "sheets", "xl/workbook.xml", "xl/worksheets/sheet")
        for ((path, name) in sheets) {
            read(name.orEmpty())
            inside(path) {
                val sheet = requireNotNull(archive.xml(path))
                val rows = mutableListOf<OfficeRow>()
                for (line in sheet.child("sheetData")?.children.orEmpty()) {
                    count()
                    val cells = mutableListOf<OfficeCell>()
                    var previous = 0
                    for (cell in line.children.filter { it.name == "c" }) {
                        val letters = cell["r"].orEmpty().takeWhile { it in 'A'..'Z' }
                        val column = letters.take(3).fold(0) { at, letter -> 26 * at + (letter - 'A') + 1 }
                        // Columns the row leaves out are one empty cell, as a spreadsheet shows them.
                        if (column > previous + 1) {
                            count()
                            cells += OfficeCell(emptyList(), span = column - previous - 1)
                        }
                        previous = column
                        val raw = cell.child("v")?.content?.toString().orEmpty()
                        cells += plain(
                            when (cell["t"]) {
                                "s" -> strings[raw.toInt()]
                                "inlineStr" -> cell.text()
                                "n", null -> formats.display(raw, cell["s"]?.toIntOrNull())
                                else -> raw
                            },
                        )
                    }
                    val number = line["r"].orEmpty()
                    read(number)
                    rows += OfficeRow(number, cells)
                }
                val blocks = mutableListOf<OfficeBlock>()
                if (rows.isNotEmpty()) {
                    count()
                    blocks += OfficeBlock.Grid(OfficeTable(rows, OfficeTableKind.Sheet))
                }
                val flow = Flow()
                sheet.children.filter { it.name == "drawing" }.forEach { flow.walk(it) }
                blocks += flow.gathered
                if (blocks.isNotEmpty() || !name.isNullOrEmpty()) sections += OfficeSection(name, blocks)
            }
        }
    }

    /**
     * How a run is styled. Only what is switched on is kept, a colour is kept when it is a colour, and a size is
     * kept between 8 and 72 points.
     */
    private fun OfficeNode?.styled(): OfficeRun {
        fun enabled(key: String): Boolean {
            val flag = this?.child(key)
            val value = flag?.get("val") ?: this?.get(key) ?: return flag != null
            return value !in setOf("none", "false", "0", "off")
        }
        val colour = this?.child("color")?.get("val") ?: this?.child("solidFill")?.child("srgbClr")?.get("val")
        val size = this?.child("sz")?.get("val")?.toIntOrNull()?.div(2) ?: this?.get("sz")?.toIntOrNull()?.div(100)
        return OfficeRun(
            "",
            bold = enabled("b"),
            italic = enabled("i"),
            underline = enabled("u"),
            strike = enabled("strike"),
            colour = colour?.takeIf(colors::matches),
            size = size?.coerceIn(8, 72),
        )
    }

    /** The description the document gives a shape or a picture, for someone who cannot see it. */
    private fun description(node: OfficeNode): String? =
        node.children.firstOrNull { it.name.startsWith("nv") }?.child("cNvPr")?.get("descr")?.takeIf { it.isNotBlank() }
}
