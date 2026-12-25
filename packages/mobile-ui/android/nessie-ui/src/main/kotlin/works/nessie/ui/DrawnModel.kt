package works.nessie.ui

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * A page somebody else designed (a wireframe, an HTML file) as boxes that already know their colours and measures.
 * `src/containers/drawnPage.ts` describes the shape; this half reads it as JSON.
 */
@Immutable
class NessieDrawnDocument internal constructor(internal val page: DrawnPage) {
    /** The width the page was designed for, or null for one that takes the width it gets. */
    val width: Float? get() = page.width

    /** The names of the pictures the page shows. The host reads them and hands them over. */
    val pictures: List<String> by lazy {
        val keys = linkedSetOf<String>()
        fun look(box: DrawnBox) {
            box.picture?.let { keys += it.key }
            box.children.forEach { look(it) }
        }
        look(page.root)
        page.layers.forEach { look(it.box) }
        keys.toList()
    }

    companion object {
        /** Null when the words are not such a page. Read a long one away from the main thread. */
        fun read(json: String): NessieDrawnDocument? = DrawnReader.read(json)?.let { NessieDrawnDocument(it) }

        /** Reads a page that is a part of a larger answer. */
        fun read(json: JSONObject): NessieDrawnDocument? = DrawnReader.read(json)?.let { NessieDrawnDocument(it) }
    }
}

internal data class DrawnPage(
    val root: DrawnBox, val width: Float? = null, val window: Float? = null, val fill: String? = null,
    val layers: List<DrawnLayer> = emptyList(),
)

internal data class DrawnLayer(val box: DrawnBox, val beside: String? = null, val side: DrawnSide = DrawnSide.Bottom)

internal enum class DrawnSide { Top, Right, Bottom, Left, Center }

/** Fixed, a part of the space around the box, or the least or most of several. */
internal sealed interface DrawnLength {
    data class Fixed(val number: Float) : DrawnLength
    data class Part(val part: Float, val plus: Float = 0f) : DrawnLength
    data class Least(val lengths: List<DrawnLength>) : DrawnLength
    data class Most(val lengths: List<DrawnLength>) : DrawnLength

    /** Null when it is a part of something nobody knows yet. */
    fun value(whole: Float?): Float? = when (this) {
        is Fixed -> number
        is Part -> whole?.let { it * part + plus }
        is Least -> lengths.mapNotNull { it.value(whole) }.minOrNull()
        is Most -> lengths.mapNotNull { it.value(whole) }.maxOrNull()
    }
}

internal data class DrawnEdge(
    val width: Float, val color: String, val dashed: Boolean = false, val offset: Float = 0f,
)

internal enum class DrawnFamily { Mono, Serif }

internal data class DrawnRun(
    val text: String, val size: Float, val color: String, val weight: Float? = null,
    val family: DrawnFamily? = null, val italic: Boolean = false, val underline: Boolean = false,
    val strike: Boolean = false, val fill: String? = null, val spacing: Float? = null, val rise: Float? = null,
    val action: String? = null,
)

internal enum class DrawnFit { Cover, Contain, Fill }

internal data class DrawnPicture(
    val key: String, val fit: DrawnFit = DrawnFit.Fill, val width: Float? = null, val height: Float? = null,
)

internal data class DrawnVector(val svg: String, val stretch: Boolean = false)

/** One column: fixed, a share of what is left, or as wide as what it holds. */
internal data class DrawnTrack(
    val size: DrawnLength? = null, val share: Float? = null, val least: DrawnLength? = null,
)

internal data class DrawnColumns(val least: DrawnLength, val keep: Boolean = false)

internal data class DrawnBlend(val angle: Float, val stops: List<Stop>) {
    data class Stop(val color: String, val offset: Float)
}

internal data class DrawnShadow(
    val x: Float, val y: Float, val blur: Float, val spread: Float, val color: String,
)

internal enum class DrawnFlow { Block, Row, Column, Grid, Line }

internal enum class DrawnWords { Start, Center, End }

internal enum class DrawnAlign { Start, Center, End, Stretch, Baseline }

internal enum class DrawnJustify { Start, Center, End, Between, Around, Evenly }

internal enum class DrawnRole { Link, Button, Field, Heading, Image }

internal data class DrawnBox(
    val id: String? = null,
    val layout: DrawnFlow? = null,
    val children: List<DrawnBox> = emptyList(),
    val runs: List<DrawnRun>? = null,
    val line: Float? = null,
    val words: DrawnWords = DrawnWords.Start,
    val single: Boolean = false,
    val cut: Boolean = false,
    val picture: DrawnPicture? = null,
    val drawing: DrawnVector? = null,

    val width: DrawnLength? = null,
    val height: DrawnLength? = null,
    val minWidth: DrawnLength? = null,
    val minHeight: DrawnLength? = null,
    val maxWidth: DrawnLength? = null,
    val maxHeight: DrawnLength? = null,
    val fit: Boolean = false,
    val inner: Boolean = false,
    val ratio: Float? = null,
    val margin: List<DrawnLength?>? = null,
    val padding: List<DrawnLength?>? = null,

    val edges: List<DrawnEdge?>? = null,
    val corners: List<DrawnLength?>? = null,
    val fill: String? = null,
    val blends: List<DrawnBlend> = emptyList(),
    val shadows: List<DrawnShadow> = emptyList(),
    val outline: DrawnEdge? = null,
    val opacity: Float = 1f,
    val clips: Boolean = false,

    /** Between rows, then between columns. */
    val gaps: List<Float> = emptyList(),
    val justify: DrawnJustify = DrawnJustify.Start,
    val align: DrawnAlign? = null,
    val wrap: Boolean = false,
    val reversed: Boolean = false,
    val tracks: List<DrawnTrack> = emptyList(),
    val columns: DrawnColumns? = null,
    val rowHeights: List<Float>? = null,
    val table: Boolean = false,

    val grow: Float = 0f,
    val shrink: Float = 1f,
    val basis: DrawnLength? = null,
    val stand: DrawnAlign? = null,
    val column: Int? = null,
    val span: Int = 1,
    val row: Int? = null,
    val rows: Int = 1,
    val breaks: Boolean = false,
    val place: List<DrawnLength?>? = null,
    val holds: Boolean = false,
    val depth: Int = 0,
    val shift: List<DrawnLength?>? = null,
    val turn: Float? = null,

    val action: String? = null,
    val role: DrawnRole? = null,
    val level: Int? = null,
    val label: String? = null,
    val silent: Boolean = false,
) {
    val gapDown get() = gaps.firstOrNull() ?: 0f
    val gapAcross get() = gaps.lastOrNull() ?: 0f

    /** What a screen reader says for the box and everything in it. */
    val spoken: String
        get() = when {
            silent -> ""
            !label.isNullOrEmpty() -> label
            runs != null -> runs.joinToString("") { it.text }.trim()
            else -> children.map { it.spoken }.filter { it.isNotEmpty() }.joinToString(" ")
        }
}

/** Room taken on the four sides of a box. */
internal data class DrawnInsets(
    val top: Float = 0f, val right: Float = 0f, val bottom: Float = 0f, val left: Float = 0f,
) {
    val across get() = left + right
    val down get() = top + bottom

    operator fun plus(other: DrawnInsets) =
        DrawnInsets(top + other.top, right + other.right, bottom + other.bottom, left + other.left)

    companion object {
        fun of(sides: List<DrawnLength?>?, whole: Float?): DrawnInsets {
            if (sides == null || sides.size != 4) return DrawnInsets()
            val values = sides.map { it?.value(whole ?: 0f) ?: 0f }
            return DrawnInsets(values[0], values[1], values[2], values[3])
        }
    }
}
