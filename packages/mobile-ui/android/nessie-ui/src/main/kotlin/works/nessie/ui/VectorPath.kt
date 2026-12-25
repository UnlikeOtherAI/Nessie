package works.nessie.ui

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Path
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

internal sealed interface VectorStep {
    data class Move(val end: Offset) : VectorStep
    data class Line(val end: Offset) : VectorStep
    data class Curve(val first: Offset, val second: Offset, val end: Offset) : VectorStep
    data object Close : VectorStep
}

/** The end of a line, and which way it runs there, in degrees. */
internal data class VectorEnd(val at: Offset, val angle: Float)

/** A path in lines and curves. [isComplete] is false when the text said something that is not a path. */
internal class VectorPath(val steps: List<VectorStep>, val isComplete: Boolean = true) {
    val drawn: Path by lazy {
        Path().also { path ->
            steps.forEach { step ->
                when (step) {
                    is VectorStep.Move -> path.moveTo(step.end.x, step.end.y)
                    is VectorStep.Line -> path.lineTo(step.end.x, step.end.y)
                    is VectorStep.Curve -> path.cubicTo(
                        step.first.x, step.first.y, step.second.x, step.second.y, step.end.x, step.end.y,
                    )
                    VectorStep.Close -> path.close()
                }
            }
        }
    }

    /** The points along the line. A curve is walked, since its handles lie outside it. */
    private fun points(parts: Int): List<Offset> {
        val found = mutableListOf<Offset>()
        var start = Offset.Zero
        steps.forEach { step ->
            when (step) {
                is VectorStep.Move -> {
                    found += step.end
                    start = step.end
                }
                is VectorStep.Line -> found += step.end
                is VectorStep.Curve -> {
                    val from = found.lastOrNull() ?: start
                    for (part in 1..parts) found += step.at(from, part / parts.toFloat())
                }
                VectorStep.Close -> found += start
            }
        }
        return found
    }

    /** The box around the drawn line, or null for a path of nothing. */
    val bounds: Rect? by lazy {
        val all = points(24)
        if (all.isEmpty()) null
        else Rect(all.minOf { it.x }, all.minOf { it.y }, all.maxOf { it.x }, all.maxOf { it.y })
    }

    fun ends(): Pair<VectorEnd, VectorEnd>? {
        val all = points(24)
        val first = all.firstOrNull() ?: return null
        val last = all.last()
        val next = all.firstOrNull { it != first } ?: first
        val before = all.lastOrNull { it != last } ?: last
        return VectorEnd(first, angle(first, next)) to VectorEnd(last, angle(before, last))
    }

    private fun angle(from: Offset, into: Offset) = (atan2(into.y - from.y, into.x - from.x) * 180 / PI).toFloat()

    companion object {
        /** Reads the `d` of a path. Reading stops at the first mistake and keeps what came before it. */
        fun read(text: String): VectorPath = VectorPathReader(text).read()

        fun polygon(points: List<Offset>, closed: Boolean): VectorPath {
            val first = points.firstOrNull() ?: return VectorPath(emptyList())
            val lines = points.drop(1).map { VectorStep.Line(it) }
            val end = if (closed) listOf(VectorStep.Close) else emptyList()
            return VectorPath(listOf(VectorStep.Move(first)) + lines + end)
        }

        fun rounded(rect: Rect, across: Float, down: Float): VectorPath {
            val width = min(across, rect.width / 2)
            val height = min(down, rect.height / 2)
            if (width <= 0 || height <= 0) {
                return polygon(listOf(rect.topLeft, rect.topRight, rect.bottomRight, rect.bottomLeft), closed = true)
            }
            // How far a handle stands from its point for a quarter of a circle.
            fun corner(from: Offset, tip: Offset, end: Offset) =
                VectorStep.Curve(from + (tip - from) * 0.5523f, end + (tip - end) * 0.5523f, end)
            val top = Offset(rect.left + width, rect.top)
            val topEnd = Offset(rect.right - width, rect.top)
            val right = Offset(rect.right, rect.top + height)
            val rightEnd = Offset(rect.right, rect.bottom - height)
            val bottom = Offset(rect.right - width, rect.bottom)
            val bottomEnd = Offset(rect.left + width, rect.bottom)
            val left = Offset(rect.left, rect.top + height)
            val leftEnd = Offset(rect.left, rect.bottom - height)
            return VectorPath(
                listOf(
                    VectorStep.Move(top), VectorStep.Line(topEnd), corner(topEnd, rect.topRight, right),
                    VectorStep.Line(rightEnd), corner(rightEnd, rect.bottomRight, bottom),
                    VectorStep.Line(bottomEnd), corner(bottomEnd, rect.bottomLeft, leftEnd),
                    VectorStep.Line(left), corner(left, rect.topLeft, top), VectorStep.Close,
                ),
            )
        }
    }
}

private fun VectorStep.Curve.at(from: Offset, part: Float): Offset {
    val rest = 1 - part
    return from * (rest * rest * rest) + first * (3 * rest * rest * part) + second * (3 * rest * part * part) +
        end * (part * part * part)
}

/** M, L, H, V, C, S, Q, T, A and Z, from the page's corner or from the last point. */
private class VectorPathReader(private val text: String) {
    private val steps = mutableListOf<VectorStep>()
    private var position = 0
    private var current = Offset.Zero
    private var start = Offset.Zero

    // The last handle of the curve before, which a smooth curve mirrors, and whether that curve had one or two.
    private var handle: Offset? = null
    private var quadratic = false

    fun read(): VectorPath = VectorPath(steps, run())

    private fun run(): Boolean {
        var command: Char? = null
        while (true) {
            skipSeparators()
            if (position >= text.length) return command != null
            if (text[position].isAsciiLetter()) command = text[position++]
            else if (command == 'Z' || command == 'z') return false
            val now = command ?: return false
            if (steps.isEmpty() && now.lowercaseChar() != 'm' || !step(now)) return false
            // More points after a move are lines.
            if (now == 'M') command = 'L'
            if (now == 'm') command = 'l'
        }
    }

    private fun step(command: Char): Boolean {
        val from = current
        val origin = if (command.isLowerCase()) from else Offset.Zero
        // Only a curve of the same kind right before lends its handle.
        val carried = handle
        val wasQuadratic = quadratic
        handle = null
        when (command.lowercaseChar()) {
            'm' -> {
                val end = point(origin) ?: return false
                steps += VectorStep.Move(end)
                current = end
                start = end
            }
            'l' -> line(point(origin) ?: return false)
            'h' -> line(Offset(origin.x + (number() ?: return false), from.y))
            'v' -> line(Offset(from.x, origin.y + (number() ?: return false)))
            'c' -> curve(
                point(origin) ?: return false, point(origin) ?: return false, point(origin) ?: return false,
            )
            's' -> curve(
                if (wasQuadratic) from else mirror(carried, from), point(origin) ?: return false,
                point(origin) ?: return false,
            )
            'q' -> quadraticCurve(point(origin) ?: return false, point(origin) ?: return false)
            't' -> quadraticCurve(if (wasQuadratic) mirror(carried, from) else from, point(origin) ?: return false)
            'a' -> return arc(origin)
            'z' -> {
                steps += VectorStep.Close
                current = start
            }
            else -> return false
        }
        return true
    }

    private fun line(end: Offset) {
        steps += VectorStep.Line(end)
        current = end
    }

    private fun curve(first: Offset, second: Offset, end: Offset) {
        steps += VectorStep.Curve(first, second, end)
        handle = second
        quadratic = false
        current = end
    }

    /** The same curve with two handles, each two thirds of the way to the one it had. */
    private fun quadraticCurve(middle: Offset, end: Offset) {
        curve(current + (middle - current) * (2 / 3f), end + (middle - end) * (2 / 3f), end)
        handle = middle
        quadratic = true
    }

    private fun arc(origin: Offset): Boolean {
        val across = number() ?: return false
        val down = number() ?: return false
        val turn = number() ?: return false
        val large = flag() ?: return false
        val sweep = flag() ?: return false
        val end = point(origin) ?: return false
        when {
            current == end -> Unit
            across == 0f || down == 0f -> line(end)
            else -> {
                steps += VectorArc(Size(abs(across), abs(down)), turn, large, sweep).curves(current, end)
                current = end
            }
        }
        return true
    }

    private fun mirror(handle: Offset?, point: Offset): Offset = if (handle == null) point else point * 2f - handle

    private fun point(origin: Offset): Offset? {
        val across = number() ?: return null
        val down = number() ?: return null
        return Offset(origin.x + across, origin.y + down)
    }

    /** One digit: `0 01 10 10` may be written `0 0110 10`. */
    private fun flag(): Boolean? {
        skipSeparators()
        val digit = text.getOrNull(position)
        if (digit != '0' && digit != '1') return null
        position++
        return digit == '1'
    }

    private fun number(): Float? {
        skipSeparators()
        val from = position
        var points = 0
        while (position < text.length) {
            val letter = text[position]
            val sign = letter == '-' || letter == '+'
            if (sign && position > from && text[position - 1].lowercaseChar() != 'e') break
            if (letter == '.' && ++points > 1) break
            val exponent = letter.lowercaseChar() == 'e' && position > from
            if (letter !in '0'..'9' && !sign && letter != '.' && !exponent) break
            position++
        }
        return text.substring(from, position).toFloatOrNull()?.takeIf { it.isFinite() }
    }

    private fun skipSeparators() {
        while (position < text.length && (text[position] <= ' ' || text[position] == ',')) position++
    }

    private fun Char.isAsciiLetter() = this in 'a'..'z' || this in 'A'..'Z'
}

/** The arc between two points, as SVG 1.1 (F.6.5) finds its centre, in curves of a quarter turn or less. */
internal class VectorArc(
    private val radii: Size, private val turn: Float, private val large: Boolean, private val sweep: Boolean,
) {
    fun curves(start: Offset, end: Offset): List<VectorStep> {
        val angle = turn * PI / 180
        // The points on a circle of radius one about an unknown centre: no turn, no stretch.
        val halfX = (start.x - end.x) / 2.0
        val halfY = (start.y - end.y) / 2.0
        val alongX = cos(angle) * halfX + sin(angle) * halfY
        val alongY = cos(angle) * halfY - sin(angle) * halfX
        // Radii too short to reach both points grow until they do.
        val reach = alongX * alongX / (radii.width * radii.width) + alongY * alongY / (radii.height * radii.height)
        val grow = max(1.0, sqrt(reach))
        val radiusX = radii.width * grow
        val radiusY = radii.height * grow
        val unitX = alongX / radiusX
        val unitY = alongY / radiusY
        val away = sqrt(max(0.0, 1 / (unitX * unitX + unitY * unitY) - 1)) * if (large == sweep) -1 else 1
        val centreX = away * unitY
        val centreY = -away * unitX
        val first = atan2(unitY - centreY, unitX - centreX)
        var swept = atan2(-unitY - centreY, -unitX - centreX) - first
        if (sweep && swept < 0) swept += 2 * PI
        if (!sweep && swept > 0) swept -= 2 * PI
        fun place(across: Double, down: Double): Offset {
            val x = (across + centreX) * radiusX
            val y = (down + centreY) * radiusY
            return Offset(
                ((start.x + end.x) / 2.0 + cos(angle) * x - sin(angle) * y).toFloat(),
                ((start.y + end.y) / 2.0 + sin(angle) * x + cos(angle) * y).toFloat(),
            )
        }
        val count = max(1, ceil(abs(swept) / (PI / 2) - 0.0001).toInt())
        val part = swept / count
        val pull = 4 / 3.0 * tan(part / 4)
        return List(count) { index ->
            val left = first + part * index
            val right = left + part
            VectorStep.Curve(
                place(cos(left) - pull * sin(left), sin(left) + pull * cos(left)),
                place(cos(right) + pull * sin(right), sin(right) - pull * cos(right)),
                if (index == count - 1) end else place(cos(right), sin(right)),
            )
        }
    }
}
