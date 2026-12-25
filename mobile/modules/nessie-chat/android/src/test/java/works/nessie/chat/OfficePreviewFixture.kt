package works.nessie.chat

import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertEquals

/** Builds a file from the parts it holds, reads it as a document, and notes every picture it asks about. */
internal fun officeFixture(
    asked: MutableList<String>, kind: PreviewKind, vararg parts: Pair<String, String>,
): OfficePreview {
    asked.clear()
    val file = File.createTempFile("preview", ".zip")
    return try {
        ZipOutputStream(file.outputStream()).use { zip ->
            for ((path, content) in parts) {
                zip.putNextEntry(ZipEntry(path))
                zip.write(content.toByteArray())
                zip.closeEntry()
            }
        }
        officePreview(file, kind) {
            asked += it.decodeToString()
            OfficeImage(it, "image/png", 8, 6)
        }
    } finally {
        file.delete()
    }
}

/** What a block says: its text, the text of its cells, or the picture it holds. */
internal fun OfficeBlock.said(): String = when (this) {
    is OfficeBlock.Text -> paragraph.runs.joinToString("") { it.text }
    is OfficeBlock.Grid -> table.rows.joinToString(" ") { row -> row.cells.joinToString(" | ") { it.said() } }
    is OfficeBlock.Picture -> "[${image.bytes.decodeToString()}]"
    is OfficeBlock.Slide -> "[slide]"
}

internal fun OfficeCell.said(): String = blocks.joinToString(" ") { it.said() }

internal fun List<OfficeBlock>.said(): String = joinToString(" ") { it.said() }

/** What a part says, with the name of its sheet first. */
internal fun OfficeSection.said(): String =
    listOfNotNull(title, blocks.takeIf { it.isNotEmpty() }?.said()).joinToString(": ")

internal fun OfficePreview.said(): String = sections.joinToString("\n") { it.said() }

internal fun OfficePreview.blocks(): List<OfficeBlock> = sections.flatMap { it.blocks }

internal fun OfficePreview.slide(): OfficeSlide = (blocks().single() as OfficeBlock.Slide).slide

/** A slide's own shapes, a group's children among them, in the order they are drawn. */
internal fun OfficeShape.leaves(): List<OfficeShape.Item> = when (this) {
    is OfficeShape.Group -> children.flatMap { it.leaves() }
    is OfficeShape.Item -> listOf(this)
}

internal fun OfficeSlide.items(): List<OfficeShape.Item> = shapes.flatMap { it.leaves() }

internal fun OfficeSlide.said(): String = items().joinToString("\n") { it.blocks.said() }

/** The one shape that `officeDeck` gives a fill. */
internal fun OfficeSlide.painted(): OfficeShape.Item = items().single { it.coat != null }

/** What lies behind the shapes of a slide. */
internal fun OfficeSlide.ground(): OfficeFill = (backdrop as OfficeBackdrop.Coat).coat.fill

internal fun assertOfficeFrame(shape: OfficeShape, left: Double, top: Double, width: Double, height: Double?) {
    val frame = when (shape) {
        is OfficeShape.Group -> shape.frame
        is OfficeShape.Item -> shape.frame
    }
    assertEquals(OfficeFrame(left, top, width, height), frame)
}

internal fun assertOfficeNear(expected: Double, actual: Double) = assertEquals(expected, actual, 1e-6)

internal fun officeDate(year: Int, month: Int, day: Int): String =
    String.format(java.util.Locale.getDefault(), "%04d-%02d-%02d", year, month, day)

internal fun officeDollars(value: Double): String = "USD " + java.text.NumberFormat.getNumberInstance().apply {
    minimumFractionDigits = 2
}.format(value)

/** The outermost points of a right arrow and of a diamond, in a box of 100 by 100. */
internal val officeArrowStart = listOf(
    OfficeSegment.Move(0.0, 25.0), OfficeSegment.Line(50.0, 25.0), OfficeSegment.Line(50.0, 0.0),
    OfficeSegment.Line(100.0, 50.0),
)

internal val officeDiamond = listOf(
    OfficeSegment.Move(50.0, 0.0), OfficeSegment.Line(100.0, 50.0), OfficeSegment.Line(50.0, 100.0),
    OfficeSegment.Line(0.0, 50.0), OfficeSegment.Close,
)

/**
 * A deck of two slides on a layout on a master, the second slide hidden. Each layer holds what the next should
 * inherit, and what it should leave out.
 */
internal fun officeDeck(
    asked: MutableList<String>,
    masterBg: String = "",
    layoutBg: String = "",
    slideBg: String = "",
    slideFlags: String = "",
    layoutFlags: String = "",
    layoutFields: String = "",
    diagram: String = "",
    geometry: String = """<prstGeom prst="rect"/>""",
    shapeFill: String = """<solidFill><srgbClr val="FFAA00"/></solidFill>""",
): OfficePreview {
    val relationship = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    fun shape(label: String, ph: String = "", hidden: String = "", geometry: String = "") =
        """<sp><nvSpPr><cNvPr $hidden/><nvPr>$ph</nvPr></nvSpPr>
            $geometry<txBody><p><r><t>$label</t></r></p></txBody></sp>"""
    val body = """<ph type="body" idx="1"/>"""
    val footer = """<ph type="ftr" idx="4"/>"""
    val position = """<spPr><xfrm><off x="100" y="100"/><ext cx="200" cy="100"/></xfrm>
        $geometry$shapeFill</spPr>"""
    return officeFixture(
        asked, PreviewKind.Slides,
        "ppt/presentation.xml" to """<presentation><sldSz cx="1000" cy="1000"/></presentation>""",
        "ppt/slides/slide1.xml" to """<sld $slideFlags><cSld>$slideBg<spTree>
            $diagram
            ${shape("Slide body", body)}
            ${shape("Slide footer", footer)}
            <pic><blip embed="logo"/></pic>
            </spTree></cSld></sld>""",
        "ppt/slides/slide2.xml" to """<sld show="0"><cSld><spTree>
            ${shape("Hidden classification")}</spTree></cSld></sld>""",
        "ppt/slides/_rels/slide1.xml.rels" to """<Relationships>
            <Relationship Id="layout" Type="$relationship/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
            <Relationship Id="logo" Target="../media/blocked.png" TargetMode="External"/>
        </Relationships>""",
        "ppt/slideLayouts/slideLayout1.xml" to """<sldLayout $layoutFlags><cSld>$layoutBg<spTree>
            ${shape("Layout legend")}
            ${shape("Layout body prompt", body, geometry = position)}
            ${shape("Layout footer", footer)}
            <pic><blip embed="logo"/></pic>
            ${shape("Hidden classification", hidden = "hidden=\"1\"")}
            </spTree></cSld>$layoutFields</sldLayout>""",
        "ppt/slideLayouts/_rels/slideLayout1.xml.rels" to """<Relationships>
            <Relationship Id="master" Type="$relationship/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
            <Relationship Id="logo" Target="../media/logo.png"/>
        </Relationships>""",
        "ppt/slideMasters/slideMaster1.xml" to """<sldMaster><cSld>$masterBg<spTree>
            ${shape("Master legend")}
            ${shape("", geometry = position)}
            ${shape("Master body prompt", body)}
            ${shape("Master footer", """<ph type="hdr" idx="5"/>""")}
            </spTree></cSld></sldMaster>""",
        "ppt/media/logo.png" to "picture",
        "ppt/media/blocked.png" to "blocked",
    )
}
