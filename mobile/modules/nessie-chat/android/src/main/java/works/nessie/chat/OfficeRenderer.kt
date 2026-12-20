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
    private var drawingId = 0
    private var relations = emptyMap<String, String>()
    private val colors = Regex("[0-9A-Fa-f]{6}")
    private val slideTemplates = mutableMapOf<String, SlideLayer>()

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
        if (node.name in setOf("sp", "pic", "graphicFrame", "grpSp", "cxnSp") && shapeHidden(node)) return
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
        val slideHeight = (800.0 * height / width).toInt().coerceIn(380, 1400)
        for ((path, _) in slides) part(path) { root ->
            if (root["show"].isOff()) return@part
            val slide = SlideLayer(root, relations)
            val layout = template(slide, "slideLayouts", "sldLayout")
            val master = layout?.let { template(it, "slideMasters", "sldMaster") }
            val slidePlaceholders = slide.shapes.mapNotNull { placeholder(it)?.index }.toSet()
            val layoutByIndex = layout?.shapes.orEmpty().mapNotNull { shape ->
                placeholder(shape)?.let { it.index to shape }
            }.toMap()
            val layoutTypes = layout?.shapes.orEmpty().mapNotNull { placeholder(it)?.masterType }.toSet()
            val slideTypes = slide.shapes.mapNotNull { shape ->
                val slot = placeholder(shape) ?: return@mapNotNull null
                (layoutByIndex[slot.index]?.let(::placeholder) ?: slot).masterType
            }.toSet()
            val masterByType = master?.shapes.orEmpty().mapNotNull { shape ->
                placeholder(shape)?.let { it.masterType to shape }
            }.toMap()

            val showMaster = !root["showMasterSp"].isOff() && !layout?.root?.get("showMasterSp").isOff()
            val palette = SlidePalette(slide, layout, master)
            val background = slideBackground(slide, layout, master, palette)
            emit("<div class='slide' style='isolation:isolate;min-height:${slideHeight}px;${background.css}'>")
            if (background.contours != null) emit(slidePaint(++drawingId, null, null, background))
            for (layer in listOfNotNull(master, layout, slide)) {
                if (layer === master && !showMaster) continue
                relations = layer.assets
                for (shape in layer.shapes) {
                    val slot = placeholder(shape)
                    if (layer !== slide) {
                        if (slot != null) {
                            if (slot.type !in slideFields) continue
                            if (layer === layout && slot.index in slidePlaceholders) continue
                            if (layer === master && (slot.masterType in layoutTypes || slot.masterType in slideTypes)) {
                                continue
                            }
                            val flag = layout?.root?.child("hf")?.get(slot.type)
                                ?: master?.root?.child("hf")?.get(slot.type)
                            if (flag.isOff()) continue
                        }
                    }
                    if (shapeHidden(shape)) continue
                    val layoutShape = if (layer === slide && slot != null) layoutByIndex[slot.index] else null
                    val masterSlot = layoutShape?.let(::placeholder) ?: slot
                    val masterShape = if (layer !== master && masterSlot != null) {
                        masterByType[masterSlot.masterType]
                    } else null
                    // Template placeholders supply geometry. Their editing prompts are never slide content.
                    val transform = transform(shape) ?: layoutShape?.let(::transform) ?: masterShape?.let(::transform)
                    slideShape(shape, transform, width, height, slideHeight.toDouble(), palette)
                }
            }
            emit("</div>")
        }
    }

    private inner class SlideLayer(val root: OfficeNode, val assets: Map<String, String>) {
        val shapes = root.child("cSld")?.child("spTree")?.slideChildren().orEmpty()
    }

    // Backgrounds are inherited separately from the master shape tree. A local
    // noFill is an explicit override and images belong to the defining part.
    private fun slideBackground(slide: SlideLayer, layout: SlideLayer?, master: SlideLayer?, palette: SlidePalette): SlideFill {
        val layers = listOfNotNull(slide, layout, master)
        val owner = layers.firstOrNull { it.root.child("cSld")?.child("bg") != null } ?: return SlideFill()
        val bg = owner.root.child("cSld")?.child("bg") ?: return SlideFill()
        val properties = bg.child("bgPr")
        val reference = bg.child("bgRef")
        val style = reference?.get("idx")?.toIntOrNull()?.takeIf { it in 1001..2000 }?.let {
            palette.theme?.root?.nested("bgFillStyleLst")?.firstOrNull()?.children?.getOrNull(it - 1001)
        }
        val fill = properties?.children?.firstOrNull { it.name.endsWith("Fill") } ?: style ?: reference ?: return SlideFill()
        if (fill.name == "blipFill") {
            val assets = if (properties == null) palette.theme?.assets else owner.assets
            val path = assets?.get(fill.child("blip")?.get("embed")) ?: return SlideFill()
            if (!path.startsWith("ppt/media/")) return SlideFill()
            val data = archive.media(path)?.let(image) ?: return SlideFill()
            visible = true
            return SlideFill("background:url(\"$data\") center/100% 100% no-repeat;")
        }
        if (fill.name == "gradFill") return palette.gradient(fill, reference)
        val color = palette.rgb(fill, reference) ?: return SlideFill()
        val light = 299 * color.take(2).toInt(16) + 587 * color.substring(2, 4).toInt(16) +
            114 * color.takeLast(2).toInt(16) > 128000
        return SlideFill("background-color:#$color;color:" + (if (light) "#000;" else "#fff;"))
    }

    private inner class SlidePalette(
        val slide: SlideLayer, val layout: SlideLayer?, val master: SlideLayer?,
    ) {
        val theme by lazy { master?.let { template(it, "theme", "theme") } }

        fun rgb(node: OfficeNode?, reference: OfficeNode? = null): String? {
            val direct = node?.child("srgbClr")?.get("val")
            if (direct != null) return direct.takeIf(colors::matches)
            val scheme = node?.child("schemeClr")?.get("val") ?: return null
            if (scheme == "phClr") return if (node === reference) null else rgb(reference)
            val mapped = slide.root.child("clrMapOvr")?.child("overrideClrMapping")?.get(scheme)
                ?: layout?.root?.child("clrMapOvr")?.child("overrideClrMapping")?.get(scheme)
                ?: master?.root?.child("clrMap")?.get(scheme) ?: scheme
            val token = theme?.root?.nested("clrScheme")?.firstOrNull()?.child(mapped)
            return (token?.child("srgbClr")?.get("val") ?: token?.child("sysClr")?.get("lastClr"))
                ?.takeIf(colors::matches)
        }

        private fun percentage(raw: String?): Double? {
            val value = raw ?: return null
            return (if (value.endsWith('%')) value.dropLast(1).toDoubleOrNull()
                else value.toIntOrNull()?.div(1000.0))?.takeIf { it in 0.0..100.0 }
        }

        fun gradient(fill: OfficeNode, reference: OfficeNode? = null): SlideFill {
            val stops = fill.nested("gs").mapNotNull { stop ->
                val color = rgb(stop, reference) ?: return@mapNotNull null
                SlideStop(color, percentage(stop["pos"]))
            }.take(32).toList()
            if (stops.size < 2) return SlideFill()
            val css = stops.joinToString(",") { stop ->
                "#" + stop.rgb + (stop.position?.let { " $it%" } ?: "")
            }
            val path = fill.child("path")
            if (path != null) {
                val rect = path.child("fillToRect")
                fun inset(edge: String) = percentage(rect?.get(edge)) ?: 0.0
                if (path["path"] in setOf("rect", "shape")) {
                    return SlideFill(contours = SlideContours(path["path"] == "shape",
                        inset("l"), inset("t"), inset("r"), inset("b"), stops))
                }
                fun center(start: String, end: String) = (100.0 + inset(start) - inset(end)) / 2
                val at = "${center("l", "r")}% ${center("t", "b")}%"
                return SlideFill("background:radial-gradient(circle at $at,$css);")
            }
            val angle = (fill.child("lin")?.get("ang")?.toLongOrNull() ?: 0L) / 60000.0
            return SlideFill("background:linear-gradient(${90 + angle}deg,$css);")
        }
    }

    private data class Placeholder(val index: Long, val type: String) {
        val masterType = when (type) {
            "ctrTitle" -> "title"
            "obj" -> "body"
            else -> type
        }
    }

    private val slideFields = setOf("dt", "ftr", "hdr", "sldNum")

    private fun String?.isOff() = this == "0" || this == "false"

    private fun template(owner: SlideLayer, directory: String, name: String): SlideLayer? {
        val path = owner.assets.values.distinct().singleOrNull { it.startsWith("ppt/$directory/") } ?: return null
        return slideTemplates.getOrPut(path) {
            val root = requireNotNull(archive.xml(path))
            require(root.name == name)
            SlideLayer(root, archive.assets(path))
        }
    }

    private fun OfficeNode.slideChildren() = children.filter {
        it.name in setOf("sp", "pic", "graphicFrame", "grpSp", "cxnSp")
    }

    private fun nonVisual(shape: OfficeNode) = shape.children.firstOrNull { it.name.startsWith("nv") }

    private fun placeholder(shape: OfficeNode): Placeholder? {
        val node = nonVisual(shape)?.child("nvPr")?.child("ph") ?: return null
        return Placeholder(node["idx"]?.toLongOrNull() ?: 0, node["type"] ?: "obj")
    }

    private fun shapeHidden(shape: OfficeNode): Boolean =
        nonVisual(shape)?.child("cNvPr")?.get("hidden") in setOf("1", "true")

    private fun transform(shape: OfficeNode): OfficeNode? =
        shape.child("spPr")?.child("xfrm") ?: shape.child("grpSpPr")?.child("xfrm") ?: shape.child("xfrm")

    private fun slideShape(
        shape: OfficeNode, transform: OfficeNode?, width: Long, height: Long, slideHeight: Double, palette: SlidePalette,
        originX: Long = 0, originY: Long = 0,
    ) {
        val offset = transform?.child("off")
        val extent = transform?.child("ext")
        val x = offset?.get("x")?.toLongOrNull()
        val y = offset?.get("y")?.toLongOrNull()
        val w = extent?.get("cx")?.toLongOrNull()
        val h = extent?.get("cy")?.toLongOrNull()
        val group = shape.name == "grpSp"
        if (x == null || y == null || w == null || w <= 0 || group && (h == null || h <= 0)) {
            if (!group) blocks(shape)
            else for (child in shape.slideChildren()) if (!shapeHidden(child)) {
                slideShape(child, this.transform(child), width, height, slideHeight, palette, originX, originY)
            }
            return
        }
        val left = (100.0 * (x.toDouble() - originX) / width).coerceIn(-100.0, 100.0)
        val top = (slideHeight * (y.toDouble() - originY) / height).coerceIn(-slideHeight, slideHeight)
        val span = (100.0 * w / width).coerceIn(0.0, 100.0)
        val boxHeight = h?.let { (slideHeight * it / height).coerceIn(0.0, slideHeight) }
        if (group && h != null && boxHeight != null) {
            // Group children use chOff/chExt coordinates, including nested groups.
            val start = transform?.child("chOff")
            val size = transform?.child("chExt")
            val childX = start?.get("x")?.toLongOrNull() ?: 0L
            val childY = start?.get("y")?.toLongOrNull() ?: 0L
            val childW = size?.get("cx")?.toLongOrNull()?.takeIf { it > 0 } ?: w
            val childH = size?.get("cy")?.toLongOrNull()?.takeIf { it > 0 } ?: h
            emit("<div style='position:absolute;left:$left%;top:${top}px;width:$span%;height:${boxHeight}px;" +
                "transform:${slideTransform(transform)};'>")
            for (child in shape.slideChildren()) if (!shapeHidden(child)) {
                slideShape(child, this.transform(child), childW, childH, boxHeight, palette, childX, childY)
            }
            emit("</div>")
            return
        }
        val props = shape.child("spPr")
        val reference = shape.child("style")?.child("fillRef")
        val fill = props?.child("gradFill")?.let { palette.gradient(it, reference) }
            ?: palette.rgb(props?.child("solidFill"), reference)?.let { SlideFill("background-color:#$it;") }
        val paint = if (fill != null && boxHeight != null && boxHeight > 0) {
            slidePaint(++drawingId, props, transform, fill)
        } else ""
        val decoration = if (paint.isNotEmpty()) "isolation:isolate;height:${boxHeight}px;" else ""
        emit("<div style='position:absolute;left:$left%;top:${top}px;width:$span%;$decoration'>")
        if (paint.isNotEmpty()) {
            visible = true
            emit(paint)
        }
        blocks(shape)
        emit("</div>")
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
