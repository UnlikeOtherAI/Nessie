package works.nessie.chat

/** What a slide asks its layout or its master for: the date, the footer, the header and the slide's number. */
private val officeFields = setOf("dt", "ftr", "hdr", "sldNum")

private fun String?.officeOff() = this == "0" || this == "false"

private fun OfficeNode.officeShapes() = children.filter { it.name in officeDrawn }

/** The content of one layer of a slide: the slide itself, its layout, or the layout's master. */
private class OfficeSlideLayer(val root: OfficeNode, val assets: Map<String, String>) {
    val shapes = root.child("cSld")?.child("spTree")?.officeShapes().orEmpty()
}

/** A place the layout or the master leaves for the slide to fill, by number and by kind. */
private data class OfficePlaceholder(val index: Long, val type: String) {
    val kind = when (type) {
        "ctrTitle" -> "title"
        "obj" -> "body"
        else -> type
    }
}

private fun officePlaceholder(shape: OfficeNode): OfficePlaceholder? {
    val node = shape.children.firstOrNull { it.name.startsWith("nv") }?.child("nvPr")?.child("ph") ?: return null
    return OfficePlaceholder(node["idx"]?.toLongOrNull() ?: 0, node["type"] ?: "obj")
}

private fun officePlaceOf(shape: OfficeNode): OfficeNode? =
    shape.child("spPr")?.child("xfrm") ?: shape.child("grpSpPr")?.child("xfrm") ?: shape.child("xfrm")

/** The layout, the master or the theme that a layer refers to, each read once. */
private fun OfficeRenderer.officeTemplate(
    owner: OfficeSlideLayer, directory: String, name: String, cache: MutableMap<String, OfficeSlideLayer>,
): OfficeSlideLayer? {
    val path = owner.assets.values.distinct().singleOrNull { it.startsWith("ppt/$directory/") } ?: return null
    return cache.getOrPut(path) {
        val root = requireNotNull(archive.xml(path))
        require(root.name == name)
        OfficeSlideLayer(root, archive.assets(path))
    }
}

/** The colours of a slide's theme, as its master maps them for it. */
private class OfficePalette(
    private val renderer: OfficeRenderer,
    private val slide: OfficeSlideLayer,
    private val layout: OfficeSlideLayer?,
    private val master: OfficeSlideLayer?,
    private val templates: MutableMap<String, OfficeSlideLayer>,
) {
    val theme: OfficeSlideLayer? by lazy { master?.let { renderer.officeTemplate(it, "theme", "theme", templates) } }

    fun rgb(node: OfficeNode?, reference: OfficeNode? = null): String? {
        val direct = node?.child("srgbClr")?.get("val")
        if (direct != null) return direct.takeIf { renderer.colors.matches(it) }
        val scheme = node?.child("schemeClr")?.get("val") ?: return null
        if (scheme == "phClr") return if (node === reference) null else rgb(reference)
        val mapped = slide.root.child("clrMapOvr")?.child("overrideClrMapping")?.get(scheme)
            ?: layout?.root?.child("clrMapOvr")?.child("overrideClrMapping")?.get(scheme)
            ?: master?.root?.child("clrMap")?.get(scheme) ?: scheme
        val token = theme?.root?.nested("clrScheme")?.firstOrNull()?.child(mapped)
        val colour = token?.child("srgbClr")?.get("val") ?: token?.child("sysClr")?.get("lastClr")
        return colour?.takeIf { renderer.colors.matches(it) }
    }

    private fun percent(raw: String?): Double? {
        val value = raw ?: return null
        return (if (value.endsWith('%')) value.dropLast(1).toDoubleOrNull() else value.toIntOrNull()?.div(1000.0))
            ?.takeIf { it in 0.0..100.0 }
    }

    /** Null when fewer than two stops have a colour that can be read. */
    fun gradient(fill: OfficeNode, reference: OfficeNode? = null): OfficeFill? {
        // As a stylesheet reads it: a stop placed before an earlier one stands where that one does.
        var reached = 0.0
        val stops = fill.nested("gs").mapNotNull { stop ->
            rgb(stop, reference)?.let { OfficeStop(it, percent(stop["pos"])) }
        }.take(32).map { stop ->
            val at = stop.position ?: return@map stop
            reached = maxOf(at, reached)
            stop.copy(position = reached)
        }.toList()
        if (stops.size < 2) return null
        val path = fill.child("path")
        if (path != null) {
            val rect = path.child("fillToRect")
            fun inset(edge: String) = percent(rect?.get(edge)) ?: 0.0
            if (path["path"] in setOf("rect", "shape")) {
                return OfficeFill.Contours(
                    path["path"] == "shape", inset("l"), inset("t"), inset("r"), inset("b"), stops,
                )
            }
            fun center(start: String, end: String) = (100.0 + inset(start) - inset(end)) / 2
            return OfficeFill.Radial(stops, center("l", "r"), center("t", "b"))
        }
        val angle = (fill.child("lin")?.get("ang")?.toLongOrNull() ?: 0L) / 60000.0
        return OfficeFill.Linear(stops, 90 + angle)
    }
}

/** A deck. Each slide stands on its layout, and the layout on its master, and shows what it leaves empty from both. */
internal fun OfficeRenderer.officeSlides() {
    val manifest = archive.xml("ppt/presentation.xml")
    val size = manifest?.child("sldSz")
    val width = size?.get("cx")?.toLongOrNull()?.takeIf { it > 0 } ?: 12192000L
    val height = size?.get("cy")?.toLongOrNull()?.takeIf { it > 0 } ?: 6858000L
    val templates = mutableMapOf<String, OfficeSlideLayer>()
    val slides = archive.ordered(manifest, "sldIdLst", "ppt/presentation.xml", "ppt/slides/slide")
    for ((path, _) in slides) inside(path) {
        val root = requireNotNull(archive.xml(path))
        if (root["show"].officeOff()) return@inside
        val slide = OfficeSlideLayer(root, relations)
        val layout = officeTemplate(slide, "slideLayouts", "sldLayout", templates)
        val master = layout?.let { officeTemplate(it, "slideMasters", "sldMaster", templates) }
        val filled = slide.shapes.mapNotNull { officePlaceholder(it)?.index }.toSet()
        val byIndex = layout?.shapes.orEmpty().mapNotNull { shape ->
            officePlaceholder(shape)?.let { it.index to shape }
        }.toMap()
        val layoutKinds = layout?.shapes.orEmpty().mapNotNull { officePlaceholder(it)?.kind }.toSet()
        val slideKinds = slide.shapes.mapNotNull { shape ->
            val slot = officePlaceholder(shape) ?: return@mapNotNull null
            (byIndex[slot.index]?.let { officePlaceholder(it) } ?: slot).kind
        }.toSet()
        val byKind = master?.shapes.orEmpty().mapNotNull { shape -> officePlaceholder(shape)?.let { it.kind to shape } }
            .toMap()

        val showMaster = !root["showMasterSp"].officeOff() && !layout?.root?.get("showMasterSp").officeOff()
        val palette = OfficePalette(this, slide, layout, master, templates)
        val backdrop = officeBackdrop(slide, layout, master, palette)
        val placed = mutableListOf<OfficeShape>()
        for (layer in listOfNotNull(master, layout, slide)) {
            if (layer === master && !showMaster) continue
            relations = layer.assets
            for (shape in layer.shapes) {
                val slot = officePlaceholder(shape)
                if (layer !== slide && slot != null) {
                    if (slot.type !in officeFields) continue
                    if (layer === layout && slot.index in filled) continue
                    if (layer === master && (slot.kind in layoutKinds || slot.kind in slideKinds)) continue
                    val flag = layout?.root?.child("hf")?.get(slot.type) ?: master?.root?.child("hf")?.get(slot.type)
                    if (flag.officeOff()) continue
                }
                if (officeHidden(shape)) continue
                val onLayout = if (layer === slide && slot != null) byIndex[slot.index] else null
                val kind = (onLayout?.let { officePlaceholder(it) } ?: slot)?.kind
                val onMaster = if (layer !== master && kind != null) byKind[kind] else null
                // A template's placeholder says where the slide's shape is; its prompt is never slide content.
                val at = officePlaceOf(shape) ?: onLayout?.let { officePlaceOf(it) }
                    ?: onMaster?.let { officePlaceOf(it) }
                officePlace(shape, at, width, height, 0L, 0L, palette, placed)
            }
        }
        val paper = (backdrop as? OfficeBackdrop.Coat)?.coat?.fill as? OfficeFill.Solid
        val content = OfficeSlide(width, height, paper?.let { officeInk(it.rgb) } ?: "000000", backdrop, placed)
        deck(content)
    }
}

/** Shapes in their places, or read one under another when they have none. A group's children use the group's frame. */
private fun OfficeRenderer.officePlace(
    shape: OfficeNode, at: OfficeNode?, width: Long, height: Long, originX: Long, originY: Long,
    palette: OfficePalette, placed: MutableList<OfficeShape>,
) {
    val offset = at?.child("off")
    val extent = at?.child("ext")
    val x = offset?.get("x")?.toLongOrNull()
    val y = offset?.get("y")?.toLongOrNull()
    val w = extent?.get("cx")?.toLongOrNull()
    val h = extent?.get("cy")?.toLongOrNull()
    val group = shape.name == "grpSp"
    if (x == null || y == null || w == null || w <= 0 || group && (h == null || h <= 0)) {
        if (!group) {
            count()
            placed += OfficeShape.Item(null, blocks = shapeText(shape))
        } else {
            for (child in shape.officeShapes()) if (!officeHidden(child)) {
                officePlace(child, officePlaceOf(child), width, height, originX, originY, palette, placed)
            }
        }
        return
    }
    val frame = OfficeFrame(
        left = (100.0 * (x - originX) / width).coerceIn(-100.0, 100.0) / 100,
        top = (100.0 * (y - originY) / height).coerceIn(-100.0, 100.0) / 100,
        width = (100.0 * w / width).coerceIn(0.0, 100.0) / 100,
        height = h?.let { (100.0 * it / height).coerceIn(0.0, 100.0) / 100 },
    )
    if (group && h != null && frame.height != null) {
        count()
        val start = at?.child("chOff")
        val size = at?.child("chExt")
        val childWidth = size?.get("cx")?.toLongOrNull()?.takeIf { it > 0 } ?: w
        val childHeight = size?.get("cy")?.toLongOrNull()?.takeIf { it > 0 } ?: h
        val childX = start?.get("x")?.toLongOrNull() ?: 0L
        val childY = start?.get("y")?.toLongOrNull() ?: 0L
        val children = mutableListOf<OfficeShape>()
        for (child in shape.officeShapes()) if (!officeHidden(child)) {
            officePlace(child, officePlaceOf(child), childWidth, childHeight, childX, childY, palette, children)
        }
        placed += OfficeShape.Group(frame, at.officeTurn(), children)
        return
    }
    val properties = shape.child("spPr")
    val reference = shape.child("style")?.child("fillRef")
    val gradient = properties?.child("gradFill")
    val fill = if (gradient != null) palette.gradient(gradient, reference)
        else palette.rgb(properties?.child("solidFill"), reference)?.let { OfficeFill.Solid(it) }
    val coat = if (fill != null && (frame.height ?: 0.0) > 0) {
        officeSilhouette(properties, at)?.let { OfficeCoat(fill, it) }
    } else null
    if (coat != null) seen()
    count()
    placed += OfficeShape.Item(frame, at.officeTurn(), coat, shapeText(shape))
}

/**
 * What lies behind the shapes. A slide inherits its layout's background and the layout its master's, but only
 * up to the nearest one that is set: saying "nothing" there is an answer too.
 */
private fun OfficeRenderer.officeBackdrop(
    slide: OfficeSlideLayer, layout: OfficeSlideLayer?, master: OfficeSlideLayer?, palette: OfficePalette,
): OfficeBackdrop {
    val owner = listOfNotNull(slide, layout, master).firstOrNull { it.root.child("cSld")?.child("bg") != null }
        ?: return OfficeBackdrop.Clear
    val background = owner.root.child("cSld")?.child("bg") ?: return OfficeBackdrop.Clear
    val properties = background.child("bgPr")
    val reference = background.child("bgRef")
    val style = reference?.get("idx")?.toIntOrNull()?.takeIf { it in 1001..2000 }?.let {
        palette.theme?.root?.nested("bgFillStyleLst")?.firstOrNull()?.children?.getOrNull(it - 1001)
    }
    val fill = properties?.children?.firstOrNull { it.name.endsWith("Fill") } ?: style ?: reference
        ?: return OfficeBackdrop.Clear
    if (fill.name == "blipFill") {
        // A picture belongs to the part that sets the background, unless the fill comes from the theme.
        val assets = if (properties == null) palette.theme?.assets else owner.assets
        val image = fill.child("blip")?.get("embed")?.let { assets?.get(it) }
            ?.takeIf { it.startsWith("ppt/media/") }?.let { shot(it) }
        if (image != null) seen()
        return image?.let { OfficeBackdrop.Picture(it) } ?: OfficeBackdrop.Clear
    }
    val colour = if (fill.name == "gradFill") palette.gradient(fill, reference)
        else palette.rgb(fill, reference)?.let { OfficeFill.Solid(it) }
    return colour?.let { OfficeBackdrop.Coat(OfficeCoat(it, officeBoxOutline)) } ?: OfficeBackdrop.Clear
}
