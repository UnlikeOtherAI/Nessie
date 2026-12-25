package works.nessie.chat

import kotlin.math.pow
import kotlin.math.roundToInt
import works.nessie.ui.NessieChartSeries

/** The most text one preview holds, in every run, cell and title together. Over it is a failure, never a cut. */
internal const val OFFICE_TEXT_LIMIT = 1_000_000

/**
 * The most one preview holds to draw: blocks, rows, cells, shapes and slides together. It is what the package can
 * hold in elements, so nothing is refused for its count alone except a deck, which draws its layout's shapes
 * on every slide.
 */
internal const val OFFICE_BLOCK_LIMIT = 70_000

/** The pixels all the pictures of one document may decode to together, whatever the size of the file. */
internal const val OFFICE_PICTURE_PIXELS = 8_000_000L

/** The longest side a picture is decoded to; a preview never shows it larger. */
internal const val OFFICE_PICTURE_EDGE = 2048

internal val OFFICE_PICTURE_TYPES = setOf("image/png", "image/jpeg")

internal data class OfficeChart(
    val title: String,
    val categories: List<String>,
    val series: List<NessieChartSeries>,
)

/** What one preview holds of a document. Over either limit the document is not read at all: it is never cut short. */
internal class OfficeBudget {
    private var characters = 0
    private var drawings = 0

    /** Counts a text, and says whether it shows something: blank text shows nothing. */
    fun text(value: String): Boolean {
        characters += value.length
        require(characters <= OFFICE_TEXT_LIMIT)
        return value.isNotBlank()
    }

    /** Counts what there is to draw. */
    fun thing(things: Int = 1) {
        drawings += things
        require(drawings <= OFFICE_BLOCK_LIMIT)
    }
}

/** A document as values, never markup: its parts in reading order, and the charts drawn beside them. */
internal data class OfficePreview(val sections: List<OfficeSection>, val charts: List<OfficeChart>)

/** One part: the header, the body or a footer of a text document, a sheet of a workbook, or a slide. */
internal data class OfficeSection(val title: String?, val blocks: List<OfficeBlock>)

internal enum class OfficeAlignment { Left, Center, Right, Justify }

internal data class OfficeRun(
    val text: String,
    val bold: Boolean = false,
    val italic: Boolean = false,
    val underline: Boolean = false,
    val strike: Boolean = false,
    /** `RRGGBB`, as the file gives it. */
    val colour: String? = null,
    /** Points, kept between 8 and 72. */
    val size: Int? = null,
)

/** `heading` is 0 for running text and 1 to 3 for a title or a heading. */
internal data class OfficeParagraph(
    val runs: List<OfficeRun>,
    val heading: Int = 0,
    val bullet: Boolean = false,
    val alignment: OfficeAlignment = OfficeAlignment.Left,
)

internal enum class OfficeTableKind { Document, Sheet, Chart }

/** `span` is the number of columns the cell covers; a cell with no blocks is an empty one. */
internal data class OfficeCell(val blocks: List<OfficeBlock>, val header: Boolean = false, val span: Int = 1)

/** `number` is a workbook's own number for the row, shown before its cells. */
internal data class OfficeRow(val number: String?, val cells: List<OfficeCell>)

internal data class OfficeTable(val rows: List<OfficeRow>, val kind: OfficeTableKind)

/** A picture of the document as it was checked: its bytes, what they are, and the pixels they decode to. */
internal class OfficeImage(val bytes: ByteArray, val mime: String, val width: Int, val height: Int) {
    override fun equals(other: Any?): Boolean = other is OfficeImage && mime == other.mime && width == other.width &&
        height == other.height && bytes.contentEquals(other.bytes)

    override fun hashCode(): Int = 31 * (31 * (31 * bytes.contentHashCode() + mime.hashCode()) + width) + height
}

internal sealed interface OfficeBlock {
    data class Text(val paragraph: OfficeParagraph) : OfficeBlock

    data class Grid(val table: OfficeTable) : OfficeBlock

    /** `description` is the description the document gives the picture, when it gives one. */
    data class Picture(val image: OfficeImage, val description: String?) : OfficeBlock

    data class Slide(val slide: OfficeSlide) : OfficeBlock
}

/** Where a shape is and how large, each as a share of its box: the slide, or the group that holds it. */
internal data class OfficeFrame(val left: Double, val top: Double, val width: Double, val height: Double?)

/** A turn of a shape's geometry: clockwise degrees and its mirrors. */
internal data class OfficeTurn(
    val degrees: Double = 0.0,
    val flipHorizontal: Boolean = false,
    val flipVertical: Boolean = false,
)

internal sealed interface OfficeShape {
    data class Group(val frame: OfficeFrame, val turn: OfficeTurn, val children: List<OfficeShape>) : OfficeShape

    /** A shape with no [frame] has no place of its own, so its blocks are read one under another. */
    data class Item(
        val frame: OfficeFrame?,
        val turn: OfficeTurn = OfficeTurn(),
        val coat: OfficeCoat? = null,
        val blocks: List<OfficeBlock>,
    ) : OfficeShape
}

/** A fill drawn inside a silhouette. */
internal data class OfficeCoat(val fill: OfficeFill, val outline: OfficeOutline)

internal data class OfficeSlide(
    /** The slide's size in the file's own units. */
    val width: Long,
    val height: Long,
    /** The colour of text that names none: black on a light background, white on a dark one. */
    val ink: String,
    val backdrop: OfficeBackdrop,
    /** Back to front, the master's shapes first. */
    val shapes: List<OfficeShape>,
)

/** What lies behind the shapes of a slide. */
internal sealed interface OfficeBackdrop {
    data object Clear : OfficeBackdrop

    data class Coat(val coat: OfficeCoat) : OfficeBackdrop

    data class Picture(val image: OfficeImage) : OfficeBackdrop
}

internal data class OfficeStop(val rgb: String, val position: Double?)

internal sealed interface OfficeFill {
    data class Solid(val rgb: String) : OfficeFill

    /** `angle` is clockwise from pointing up. */
    data class Linear(val stops: List<OfficeStop>, val angle: Double) : OfficeFill

    /** The centre of the circles, in percent of the box. */
    data class Radial(val stops: List<OfficeStop>, val centerX: Double, val centerY: Double) : OfficeFill

    /** Shapes inside one another, from the edge of the box to a rectangle inset by each side, in percent. */
    data class Contours(
        val followsOutline: Boolean,
        val left: Double,
        val top: Double,
        val right: Double,
        val bottom: Double,
        val stops: List<OfficeStop>,
    ) : OfficeFill
}

internal sealed interface OfficeSegment {
    data class Move(val x: Double, val y: Double) : OfficeSegment

    data class Line(val x: Double, val y: Double) : OfficeSegment

    data class Bend(val controlX: Double, val controlY: Double, val x: Double, val y: Double) : OfficeSegment

    data class Curve(val x1: Double, val y1: Double, val x2: Double, val y2: Double, val x: Double, val y: Double) :
        OfficeSegment

    /** From where the outline is to a point, on an ellipse whose axes lie along the box's. */
    data class Arc(val radiusX: Double, val radiusY: Double, val x: Double, val y: Double, val clockwise: Boolean) :
        OfficeSegment

    data object Close : OfficeSegment
}

/** A silhouette in a box of 100 by 100. */
internal data class OfficeOutline(val segments: List<OfficeSegment>)

/** The pixels left to the pictures of one document. A picture that is the wrong kind or does not fit is left out. */
internal class OfficePictureRoom(private var left: Long = OFFICE_PICTURE_PIXELS) {
    fun admit(width: Int, height: Int, mime: String): Boolean {
        val pixels = width.toLong() * height
        if (width <= 0 || height <= 0 || pixels > left || mime !in OFFICE_PICTURE_TYPES) return false
        left -= pixels
        return true
    }
}

/** Every second sample again until the longest side fits [edge]: the sampling a decoder takes. */
internal fun officePictureSample(width: Int, height: Int, edge: Int = OFFICE_PICTURE_EDGE): Int {
    var sample = 1
    while (maxOf(width, height) / sample > edge) sample *= 2
    return sample
}

internal fun officeArgb(colour: String): Long = 0xFF000000L or colour.toLong(16)

/** Black on a background light enough for it, white on the rest. */
internal fun officeInk(background: String): String =
    if (299 * officeChannel(background, 0) + 587 * officeChannel(background, 2) +
        114 * officeChannel(background, 4) > 128_000
    ) "000000" else "FFFFFF"

/** A colour blended [t] of the way from [colour] to [target], as `RRGGBB`. */
internal fun officeBlend(colour: String, target: String, t: Double): String = (0..4 step 2).joinToString("") { at ->
    val from = officeChannel(colour, at)
    (from + t * (officeChannel(target, at) - from)).roundToInt().toString(16).padStart(2, '0').uppercase()
}

/** The contrast two colours need to be read as text on its surface. */
private const val OFFICE_READABLE_CONTRAST = 4.5
private const val OFFICE_READABLE_STEPS = 16

private fun officeChannel(colour: String, at: Int) = colour.substring(at, at + 2).toInt(16)

private fun officeLuminance(colour: String): Double {
    fun channel(at: Int): Double {
        val value = officeChannel(colour, at) / 255.0
        return if (value <= 0.03928) value / 12.92 else ((value + 0.055) / 1.055).pow(2.4)
    }
    return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
}

/** How far apart two colours are, as text and its surface: 1 is none and 21 is black on white. */
internal fun officeContrast(first: String, second: String): Double {
    val a = officeLuminance(first)
    val b = officeLuminance(second)
    return (maxOf(a, b) + 0.05) / (minOf(a, b) + 0.05)
}

/**
 * The file's colour made readable on [surface]: a colour too dark for a dark surface is lightened towards
 * white, one too light for a light surface is darkened towards black, and its hue stays. A colour that can
 * already be read is given back as it is.
 */
internal fun officeReadable(colour: String, surface: String): String {
    if (officeContrast(colour, surface) >= OFFICE_READABLE_CONTRAST) return colour
    val target = if (officeContrast("FFFFFF", surface) >= officeContrast("000000", surface)) "FFFFFF" else "000000"
    for (step in 1..OFFICE_READABLE_STEPS) {
        val mixed = officeBlend(colour, target, step.toDouble() / OFFICE_READABLE_STEPS)
        if (officeContrast(mixed, surface) >= OFFICE_READABLE_CONTRAST) return mixed
    }
    return target
}
