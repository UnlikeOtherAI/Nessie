package works.nessie.chat

import works.nessie.ui.NessieVectorDocument

internal data class HomeWidgetRect(val left: Float, val top: Float, val width: Float, val height: Float) {
    val right get() = left + width
    val bottom get() = top + height
}

/** A colour of the design, with how much of it is left. */
internal data class HomeWidgetInk(val color: HomeWidgetColor, val alpha: Float = 1f)

/** What is drawn of a layout, with every place already decided. Colours wait for light or dark. */
internal sealed interface HomeWidgetMark {
    class Words(val rect: HomeWidgetRect, val lines: HomeWidgetLines, val ink: HomeWidgetInk) : HomeWidgetMark
    class Icon(val rect: HomeWidgetRect, val glyph: Int, val ink: HomeWidgetInk) : HomeWidgetMark
    class Drawing(val rect: HomeWidgetRect, val drawing: NessieVectorDocument) : HomeWidgetMark

    /** [below] is the radius of the two lower corners. */
    class Ground(
        val rect: HomeWidgetRect, val radius: Float, val ink: HomeWidgetInk, val below: Float = radius,
    ) : HomeWidgetMark

    class Ring(
        val rect: HomeWidgetRect, val thickness: Float, val done: Float, val ink: HomeWidgetInk,
        val track: HomeWidgetInk,
    ) : HomeWidgetMark

    class Line(val rect: HomeWidgetRect, val points: List<Pair<Float, Float>>, val ink: HomeWidgetInk) : HomeWidgetMark

    /** Drawn together: faded as one, or cut to a rounded shape. */
    class Group(val marks: List<HomeWidgetMark>, val opacity: Float, val cut: HomeWidgetRect?, val radius: Float) :
        HomeWidgetMark
}

/** A part somebody can tap. */
internal class HomeWidgetArea(val rect: HomeWidgetRect, val target: String, val words: String)

/** A layout ready to draw. [words] is what a screen reader says of it. */
internal class HomeWidgetScene(val marks: List<HomeWidgetMark>, val areas: List<HomeWidgetArea>, val words: String)

/** Words set in lines. [baseline] is where the last one stands, and [drawn] what the measurer that set them draws. */
internal class HomeWidgetLines(
    val width: Float, val height: Float, val baseline: Float = height, val drawn: Any? = null,
)

/** Sets words in lines. The device does it with its fonts; a test with letters of one width. */
internal fun interface HomeWidgetTypesetter {
    /** As few lines as fit in [width], and no more than fit in [height]. Null is as much as they want. */
    fun set(text: String, look: HomeWidgetNode.Words, width: Float?, height: Float?): HomeWidgetLines
}
