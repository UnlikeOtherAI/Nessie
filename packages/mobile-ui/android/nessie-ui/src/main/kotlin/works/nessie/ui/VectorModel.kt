package works.nessie.ui

import android.graphics.BitmapFactory
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.tan

/** A drawing, resolved: every reference followed and every style read. Drawing it needs nothing else. */
internal sealed interface VectorItem {
    class Shape(
        val path: VectorPath, val fill: VectorPaint, val evenOdd: Boolean, val stroke: VectorPaint,
        val line: VectorLine,
    ) : VectorItem

    class Words(val runs: List<VectorRun>) : VectorItem

    /** A picture inside the file. It is decoded once, when it is first drawn. */
    class Picture(private val bytes: ByteArray, val rect: Rect) : VectorItem {
        val image: ImageBitmap? by lazy {
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            var sample = 1
            while (maxOf(bounds.outWidth, bounds.outHeight) / sample > LARGEST) sample *= 2
            BitmapFactory.decodeByteArray(
                bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample },
            )?.asImageBitmap()
        }
    }

    class Group(
        val items: List<VectorItem>, val transform: VectorMatrix = VectorMatrix(), val opacity: Float = 1f,
        val clip: VectorClip? = null,
    ) : VectorItem

    companion object {
        private const val LARGEST = 2048

        /** The room the shapes take, which a gradient or clip measured in parts refers to. Lines have no width here. */
        fun bounds(items: List<VectorItem>): Rect? = items.fold<VectorItem, Rect?>(null) { box, item ->
            val inside = when (item) {
                is Shape -> item.path.bounds
                is Picture -> item.rect
                is Group -> bounds(item.items)?.let { item.transform.place(it) }
                is Words -> null
            }
            when {
                inside == null -> box
                box == null -> inside
                else -> Rect(
                    minOf(box.left, inside.left), minOf(box.top, inside.top), maxOf(box.right, inside.right),
                    maxOf(box.bottom, inside.bottom),
                )
            }
        }
    }
}

/** The shapes a group shows through, together. [boxed]: measured in parts of what it clips. */
internal class VectorClip(val holes: List<Hole>, val boxed: Boolean = false) {
    class Hole(val path: VectorPath, val transform: VectorMatrix, val evenOdd: Boolean)
}

internal data class VectorLine(
    val width: Float = 1f, val cap: String = "butt", val join: String = "miter", val miter: Float = 4f,
    val dash: List<Float> = emptyList(), val phase: Float = 0f,
)

internal sealed interface VectorPaint {
    data object None : VectorPaint
    data class Plain(val color: Color) : VectorPaint
    data class Gradient(val gradient: VectorGradient) : VectorPaint
}

/**
 * From the first point to the second; for a radial one the focus and the middle.
 * [boxed]: measured in parts of the shape, not in the drawing's units.
 */
internal data class VectorGradient(
    val stops: List<Stop>, val radial: Boolean, val from: Offset, val into: Offset, val radius: Float,
    val boxed: Boolean, val transform: VectorMatrix,
) {
    data class Stop(val offset: Float, val color: Color)

    fun faded(opacity: Float): VectorGradient =
        if (opacity >= 1) this else copy(stops = stops.map { it.copy(color = it.color.faded(opacity)) })
}

internal enum class VectorFace { Plain, Serif, Mono }

internal enum class VectorAnchor { Start, Middle, End }

/** Words on one line. A run without a place follows the run before it. */
internal data class VectorRun(
    val text: String,
    val across: Float?,
    val down: Float?,
    val shift: Offset,
    val size: Float,
    val weight: Int,
    val italic: Boolean,
    val face: VectorFace,
    val anchor: VectorAnchor,
    /** The part of the letter size by which the words hang below where they are placed. */
    val drop: Float,
    val spacing: Float,
    val color: Color,
)

/** Where a point goes: `x' = a·x + c·y + e`, `y' = b·x + d·y + f`. */
internal data class VectorMatrix(
    val a: Float = 1f, val b: Float = 0f, val c: Float = 0f, val d: Float = 1f, val e: Float = 0f, val f: Float = 0f,
) {
    val isIdentity get() = this == VectorMatrix()

    fun place(point: Offset) = Offset(a * point.x + c * point.y + e, b * point.x + d * point.y + f)

    fun place(rect: Rect): Rect {
        val corners = listOf(rect.topLeft, rect.topRight, rect.bottomLeft, rect.bottomRight).map { place(it) }
        return Rect(corners.minOf { it.x }, corners.minOf { it.y }, corners.maxOf { it.x }, corners.maxOf { it.y })
    }

    /** First [inner], then this. */
    operator fun times(inner: VectorMatrix) = VectorMatrix(
        a * inner.a + c * inner.b, b * inner.a + d * inner.b, a * inner.c + c * inner.d, b * inner.c + d * inner.d,
        a * inner.e + c * inner.f + e, b * inner.e + d * inner.f + f,
    )

    companion object {
        fun move(across: Float, down: Float) = VectorMatrix(e = across, f = down)
        fun scale(across: Float, down: Float = across) = VectorMatrix(a = across, d = down)
        fun turn(degrees: Float): VectorMatrix {
            val angle = degrees * PI / 180
            return VectorMatrix(
                cos(angle).toFloat(), sin(angle).toFloat(), -sin(angle).toFloat(), cos(angle).toFloat(),
            )
        }

        fun boxed(rect: Rect?): VectorMatrix =
            if (rect == null) VectorMatrix() else move(rect.left, rect.top) * scale(rect.width, rect.height)

        /** `transform`. */
        fun read(words: String): VectorMatrix = words.split(')').fold(VectorMatrix()) { whole, part ->
            val numbers = VectorLength.list(part.substringAfter('(', "").replace("deg", ""))
            val name = part.substringBefore('(').trim(',', ' ', '\n', '\t', '\r')
            if (numbers.isEmpty()) whole else whole * one(name, numbers)
        }

        private fun one(name: String, numbers: List<Float>): VectorMatrix {
            val first = numbers[0]
            val second = numbers.getOrNull(1)
            val slope = tan(first * PI / 180).toFloat()
            return when (name) {
                "translate" -> move(first, second ?: 0f)
                "translateX" -> move(first, 0f)
                "translateY" -> move(0f, first)
                "scale" -> scale(first, second ?: first)
                "rotate" ->
                    if (numbers.size < 3) turn(first)
                    else move(numbers[1], numbers[2]) * turn(first) * move(-numbers[1], -numbers[2])
                "skewX" -> VectorMatrix(c = slope)
                "skewY" -> VectorMatrix(b = slope)
                "matrix" ->
                    if (numbers.size < 6) VectorMatrix()
                    else VectorMatrix(numbers[0], numbers[1], numbers[2], numbers[3], numbers[4], numbers[5])
                else -> VectorMatrix()
            }
        }

        /** `viewBox`. */
        fun box(words: String?): Rect? {
            val numbers = VectorLength.list(words.orEmpty())
            if (numbers.size != 4 || numbers[2] <= 0 || numbers[3] <= 0) return null
            return Rect(numbers[0], numbers[1], numbers[0] + numbers[2], numbers[1] + numbers[3])
        }

        /** `preserveAspectRatio`. */
        fun fit(box: Rect, frame: Rect, ratio: String?): VectorMatrix {
            var across = frame.width / box.width
            var down = frame.height / box.height
            val words = ratio ?: "xMidYMid meet"
            if ("none" !in words) {
                across = if ("slice" in words) maxOf(across, down) else minOf(across, down)
                down = across
            }
            fun share(least: String, most: String) = if (least in words) 0f else if (most in words) 1f else 0.5f
            val left = frame.left + (frame.width - box.width * across) * share("xMin", "xMax")
            val top = frame.top + (frame.height - box.height * down) * share("YMin", "YMax")
            return move(left, top) * scale(across, down) * move(-box.left, -box.top)
        }
    }
}
