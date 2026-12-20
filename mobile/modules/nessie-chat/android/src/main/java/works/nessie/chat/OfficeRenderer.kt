package works.nessie.chat

import works.nessie.ui.NessieTrendPoint

internal data class OfficeChart(val title: String, val series: List<String>, val points: List<NessieTrendPoint>)
internal data class OfficePreview(val html: String, val charts: List<OfficeChart>)

/** All markup is generated here. Document text and labels can never become
 * markup, and numeric positions and formatting use bounded, typed values. */
internal class OfficeRenderer(
    private val archive: OfficePackage, private val image: (ByteArray) -> String?,
) {
    private val html = StringBuilder()
    private val charts = mutableListOf<OfficeChart>()
    private var visible = false
    private var relations = emptyMap<String, String>()
    private val colors = Regex("[0-9A-Fa-f]{6}")

    private fun emit(value: String) {
        require(html.length + value.length <= 6_000_000)
        html.append(value)
    }

    private fun text(value: String) {
        if (value.isNotBlank()) visible = true
        emit(value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;"))
    }

    fun render(kind: PreviewKind): OfficePreview {
        emit("""<style>body{font:16px sans-serif;margin:16px;overflow-wrap:anywhere}
            p{margin:.3em 0;white-space:pre-wrap}img{max-width:100%;height:auto}
            table{border-collapse:collapse;margin:10px 0}td,th{border:1px solid #aaa;padding:5px}
            th{background:#eee}section+section{border-top:2px solid #999;margin-top:1em}
            .slide{position:relative;min-height:380px}.slide p{margin:0}
            .sheet td{min-width:6em;white-space:pre-wrap}</style>""")
        when (kind) {
            PreviewKind.Word -> part("word/document.xml") { document ->
                fun margins(kind: String) {
                    document.nested(kind + "Reference").mapNotNull { relations[it["id"]] }
                        .filter { it.startsWith("word/" + kind) }.distinct().forEach { part(it, ::blocks) }
                }
                margins("header")
                blocks(document)
                margins("footer")
            }
            PreviewKind.Slides -> slides()
            PreviewKind.Workbook -> workbook()
            else -> error("Unsupported document")
        }
        require(visible)
        return OfficePreview(html.toString(), charts)
    }

    private fun part(path: String, draw: (OfficeNode) -> Unit) {
        val previous = relations
        relations = archive.assets(path)
        emit("<section>")
        draw(requireNotNull(archive.xml(path)))
        emit("</section>")
        relations = previous
    }

    private fun blocks(node: OfficeNode) {
        when (node.name) {
            "del", "moveFrom", "fallback", "Fallback", "instrText", "object", "pPr", "rPr" -> return
            "tbl", "tr", "tc" -> {
                val tag = if (node.name == "tbl") "table" else if (node.name == "tc") "td" else "tr"
                emit("<$tag>")
                node.children.forEach(::blocks)
                emit("</$tag>")
            }
            "p" -> {
                val props = node.child("pPr")
                val style = props?.child("pStyle")?.get("val").orEmpty()
                val tag = when (style) {
                    "Title", "Heading1" -> "h1"
                    "Heading2" -> "h2"
                    "Heading3" -> "h3"
                    else -> "p"
                }
                val align = when (props?.child("jc")?.get("val") ?: props?.get("algn")) {
                    "center", "ctr" -> "center"
                    "right", "end", "r" -> "right"
                    "both", "just" -> "justify"
                    else -> "left"
                }
                emit("<$tag style='text-align:$align'>")
                if (props?.child("numPr") != null || props?.child("buChar") != null) emit("• ")
                node.children.forEach(::blocks)
                emit("</$tag>")
            }
            "r" -> {
                val props = node.child("rPr")
                fun enabled(key: String): Boolean {
                    val flag = props?.child(key)
                    val value = flag?.get("val") ?: props?.get(key) ?: return flag != null
                    return value !in setOf("none", "false", "0", "off")
                }
                val style = buildString {
                    if (enabled("b")) append("font-weight:bold;")
                    if (enabled("i")) append("font-style:italic;")
                    if (enabled("u")) append("text-decoration:underline;")
                    if (enabled("strike")) append("text-decoration:line-through;")
                    val color = props?.child("color")?.get("val")
                        ?: props?.child("solidFill")?.child("srgbClr")?.get("val")
                    if (color != null && colors.matches(color)) append("color:#$color;")
                    val size = props?.child("sz")?.get("val")?.toIntOrNull()?.div(2)
                        ?: props?.get("sz")?.toIntOrNull()?.div(100)
                    if (size != null) append("font-size:" + size.coerceIn(8, 72) + "pt;")
                }
                if (style.isNotEmpty()) emit("<span style='$style'>")
                node.children.forEach(::blocks)
                if (style.isNotEmpty()) emit("</span>")
            }
            "t" -> text(node.content.toString())
            "tab" -> emit("&#9;")
            "br", "cr" -> emit("<br>")
            "blip" -> {
                val path = relations[node["embed"]] ?: return
                if ("/media/" !in path) return
                val data = archive.media(path)?.let(image) ?: return
                emit("<img src='$data'>")
                visible = true
            }
            "chart" -> relations[node["id"]]?.takeIf { "/charts/" in it }?.let(::chart)
            "drawing" -> {
                val path = relations[node["id"]]
                if (path != null && "/drawings/" in path) {
                    part(path) { drawing ->
                        drawing.nested("pic").forEach(::blocks)
                        drawing.nested("chart").forEach(::blocks)
                    }
                } else node.children.forEach(::blocks)
            }
            else -> node.children.forEach(::blocks)
        }
    }

    private fun slides() {
        val manifest = archive.xml("ppt/presentation.xml")
        val size = manifest?.child("sldSz")
        val width = size?.get("cx")?.toLongOrNull()?.takeIf { it > 0 } ?: 12192000L
        val height = size?.get("cy")?.toLongOrNull()?.takeIf { it > 0 } ?: 6858000L
        val slides = archive.ordered(manifest, "sldIdLst", "ppt/presentation.xml", "ppt/slides/slide")
        for ((path, _) in slides) part(path) { root ->
            val slideHeight = (800.0 * height / width).toInt().coerceIn(380, 1400)
            emit("<div class='slide' style='min-height:" + slideHeight + "px'>")
            for (shape in root.child("cSld")?.child("spTree")?.children.orEmpty()) {
                val transform = shape.child("spPr")?.child("xfrm") ?: shape.child("xfrm")
                val offset = transform?.child("off")
                val extent = transform?.child("ext")
                val x = offset?.get("x")?.toLongOrNull()
                val y = offset?.get("y")?.toLongOrNull()
                val w = extent?.get("cx")?.toLongOrNull()
                if (x != null && y != null && w != null && w > 0) {
                    val left = (100.0 * x / width).coerceIn(0.0, 98.0)
                    val top = (slideHeight.toDouble() * y / height).coerceIn(0.0, slideHeight.toDouble())
                    val span = (100.0 * w / width).coerceIn(2.0, 100.0 - left)
                    emit("<div style='position:absolute;left:$left%;top:" + top + "px;width:$span%'>")
                    blocks(shape)
                    emit("</div>")
                } else blocks(shape)
            }
            emit("</div>")
        }
    }

    private fun workbook() {
        val strings = archive.xml("xl/sharedStrings.xml")?.children.orEmpty().map { it.text() }
        val manifest = archive.xml("xl/workbook.xml")
        val formats = OfficeCellFormats(archive.xml("xl/styles.xml"),
            manifest?.child("workbookPr")?.get("date1904") in setOf("true", "1"))
        val sheets = archive.ordered(manifest, "sheets", "xl/workbook.xml", "xl/worksheets/sheet")
        for ((path, name) in sheets) part(path) { sheet ->
            name?.let { emit("<h3>"); text(it); emit("</h3>") }
            emit("<table class='sheet'>")
            for (row in sheet.child("sheetData")?.children.orEmpty()) {
                emit("<tr><th>")
                text(row["r"].orEmpty())
                emit("</th>")
                var previous = 0
                for (cell in row.children.filter { it.name == "c" }) {
                    val letters = cell["r"].orEmpty().takeWhile { it in 'A'..'Z' }
                    val column = letters.take(3).fold(0) { acc, ch -> 26 * acc + (ch - 'A') + 1 }
                    if (column > previous + 1) emit("<td colspan='" + (column - previous - 1) + "'></td>")
                    previous = column
                    val raw = cell.child("v")?.content?.toString().orEmpty()
                    emit("<td>")
                    text(when (cell["t"]) {
                        "s" -> strings[raw.toInt()]
                        "inlineStr" -> cell.text()
                        "n", null -> formats.display(raw, cell["s"]?.toIntOrNull())
                        else -> raw
                    })
                    emit("</td>")
                }
                emit("</tr>")
            }
            emit("</table>")
            sheet.children.filter { it.name == "drawing" }.forEach(::blocks)
        }
    }

    private fun chart(path: String) {
        val root = archive.xml(path)?.child("chart") ?: return
        val series = root.nested("ser").take(32).toList()
        if (series.isEmpty()) return
        fun OfficeNode?.points() = this?.nested("pt")?.mapNotNull { point ->
            val index = point["idx"]?.toIntOrNull() ?: return@mapNotNull null
            index to point.child("v")?.content?.toString().orEmpty()
        }?.toMap().orEmpty()
        val labels = series.map { (it.child("cat") ?: it.child("xVal")).points() }
        val values = series.map { (it.child("val") ?: it.child("yVal")).points() }
        val columns = series.mapIndexed { i, item ->
            item.child("tx").points().values.firstOrNull()
                ?: item.child("tx")?.child("v")?.content?.toString() ?: (i + 1).toString()
        }
        val title = root.child("title")?.text().orEmpty()
        val points = mutableListOf<NessieTrendPoint>()
        if (title.isNotBlank()) { emit("<strong>"); text(title); emit("</strong>") }
        emit("<table><tr><th></th>")
        for (column in columns) { emit("<th>"); text(column); emit("</th>") }
        emit("</tr>")
        for (index in values.flatMap { it.keys }.distinct().sorted()) {
            val label = labels.firstNotNullOfOrNull { it[index] } ?: (index + 1).toString()
            emit("<tr><th>")
            text(label)
            emit("</th>")
            for (data in values) { emit("<td>"); text(data[index].orEmpty()); emit("</td>") }
            emit("</tr>")
            points.add(NessieTrendPoint(label, values.map { it[index]?.toDoubleOrNull()?.takeIf(Double::isFinite) }))
        }
        emit("</table>")
        if (points.isNotEmpty()) charts.add(OfficeChart(title, columns, points))
    }
}
