package works.nessie.chat

import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/** The most parts one silhouette holds. A longer one is not a silhouette and gets no fill. */
internal const val OFFICE_OUTLINE_PARTS = 2_048

/** The box itself, as a silhouette. */
internal val officeBoxOutline = OfficeOutline(listOf(
    OfficeSegment.Move(0.0, 0.0), OfficeSegment.Line(100.0, 0.0), OfficeSegment.Line(100.0, 100.0),
    OfficeSegment.Line(0.0, 100.0), OfficeSegment.Close,
))

private fun officePolygon(vararg points: Int): OfficeOutline {
    val parts = mutableListOf<OfficeSegment>(OfficeSegment.Move(points[0].toDouble(), points[1].toDouble()))
    for (at in 2 until points.size step 2) parts += OfficeSegment.Line(points[at].toDouble(), points[at + 1].toDouble())
    return OfficeOutline(parts + OfficeSegment.Close)
}

/** The silhouette of a preset shape in a box of 100 by 100. */
private fun officePreset(name: String?): OfficeOutline = when (name) {
    "ellipse" -> OfficeOutline(listOf(
        OfficeSegment.Move(0.0, 50.0), OfficeSegment.Arc(50.0, 50.0, 100.0, 50.0, clockwise = false),
        OfficeSegment.Arc(50.0, 50.0, 0.0, 50.0, clockwise = false), OfficeSegment.Close,
    ))
    "roundRect" -> OfficeOutline(listOf(
        OfficeSegment.Move(16.0, 0.0), OfficeSegment.Line(84.0, 0.0), OfficeSegment.Bend(100.0, 0.0, 100.0, 16.0),
        OfficeSegment.Line(100.0, 84.0), OfficeSegment.Bend(100.0, 100.0, 84.0, 100.0),
        OfficeSegment.Line(16.0, 100.0), OfficeSegment.Bend(0.0, 100.0, 0.0, 84.0),
        OfficeSegment.Line(0.0, 16.0), OfficeSegment.Bend(0.0, 0.0, 16.0, 0.0), OfficeSegment.Close,
    ))
    "rightArrow" -> officePolygon(0, 25, 50, 25, 50, 0, 100, 50, 50, 100, 50, 75, 0, 75)
    "leftArrow" -> officePolygon(100, 25, 50, 25, 50, 0, 0, 50, 50, 100, 50, 75, 100, 75)
    "upArrow" -> officePolygon(25, 100, 25, 50, 0, 50, 50, 0, 100, 50, 75, 50, 75, 100)
    "downArrow" -> officePolygon(25, 0, 25, 50, 0, 50, 50, 100, 100, 50, 75, 50, 75, 0)
    "leftRightArrow" -> officePolygon(0, 50, 25, 0, 25, 25, 75, 25, 75, 0, 100, 50, 75, 100, 75, 75, 25, 75, 25, 100)
    "upDownArrow" -> officePolygon(50, 0, 100, 25, 75, 25, 75, 75, 100, 75, 50, 100, 0, 75, 25, 75, 25, 25, 0, 25)
    "triangle" -> officePolygon(0, 100, 50, 0, 100, 100)
    "rtTriangle" -> officePolygon(0, 0, 100, 100, 0, 100)
    "diamond", "flowChartDecision" -> officePolygon(50, 0, 100, 50, 50, 100, 0, 50)
    "chevron" -> officePolygon(0, 0, 75, 0, 100, 50, 75, 100, 0, 100, 25, 50)
    "hexagon" -> officePolygon(25, 0, 75, 0, 100, 50, 75, 100, 25, 100, 0, 50)
    "parallelogram" -> officePolygon(25, 0, 100, 0, 75, 100, 0, 100)
    "trapezoid" -> officePolygon(20, 0, 80, 0, 100, 100, 0, 100)
    "pentagon" -> officePolygon(50, 0, 100, 38, 81, 100, 19, 100, 0, 38)
    "star5" -> officePolygon(50, 0, 62, 38, 100, 38, 69, 61, 81, 100, 50, 76, 19, 100, 31, 61, 0, 38, 38, 38)
    "plus" -> officePolygon(
        35, 0, 65, 0, 65, 35, 100, 35, 100, 65, 65, 65, 65, 100, 35, 100, 35, 65, 0, 65, 0, 35, 35, 35,
    )
    "line", "straightConnector1" -> OfficeOutline(emptyList())
    else -> officeBoxOutline
}

/**
 * The silhouette a shape's fill is drawn in. Null for a line, or for geometry that cannot be read: these get no fill.
 */
internal fun officeSilhouette(properties: OfficeNode?, transform: OfficeNode?): OfficeOutline? {
    val custom = properties?.child("custGeom")
    if (custom != null) return officeCustomOutline(custom, transform)
    return officePreset(properties?.child("prstGeom")?.get("prst")).takeIf { it.segments.isNotEmpty() }
}

// DrawingML paths use their own coordinate system or the shape's extents. Resolve dimensions and common guide
// formulas as numbers. Never evaluate document code.
private class OfficeCoordinates(val width: Double, val height: Double) {
    private val guides = mutableMapOf<String, Double>()

    fun value(key: String?): Double? {
        if (key == null || key.length > 100) return null
        guides[key]?.let { return it }
        key.toLongOrNull()?.let { return it.toDouble() }
        return when (key) {
            "l", "t" -> 0.0
            "w", "r" -> width
            "h", "b" -> height
            "hc" -> width / 2
            "vc" -> height / 2
            "ls" -> maxOf(width, height)
            "ss" -> minOf(width, height)
            else -> {
                val divisor = key.substringAfter('d', "").toIntOrNull()?.takeIf { it > 0 } ?: return null
                when (val name = key.substringBefore('d')) {
                    "w" -> width / divisor
                    "h" -> height / divisor
                    "ss" -> minOf(width, height) / divisor
                    else -> {
                        if (!name.endsWith("c")) return null
                        val n = name.dropLast(1).ifEmpty { "1" }.toIntOrNull() ?: return null
                        21600000.0 * n / divisor
                    }
                }
            }
        }
    }

    fun define(node: OfficeNode) {
        val key = node["name"]?.takeIf { it.length <= 100 } ?: return
        val fields = node["fmla"]?.takeIf { it.length <= 400 }?.trim()?.split(Regex("\\s+")) ?: return
        val args = fields.drop(1).map { value(it) ?: return }
        val a = args.firstOrNull() ?: return
        val b = args.getOrNull(1)
        val c = args.getOrNull(2)
        val result = when (fields[0]) {
            "val" -> a
            "abs" -> abs(a)
            "min" -> minOf(a, b ?: return)
            "max" -> maxOf(a, b ?: return)
            "*/" -> a * (b ?: return) / (c ?: return)
            "+-" -> a + (b ?: return) - (c ?: return)
            "+/" -> (a + (b ?: return)) / (c ?: return)
            "?:" -> (if (a > 0) b else c) ?: return
            "pin" -> minOf(maxOf(a, b ?: return), c ?: return)
            else -> return
        }
        if (result.isFinite() && abs(result) <= 1e18) guides[key] = result
    }
}

private fun officeCustomOutline(geometry: OfficeNode, transform: OfficeNode?): OfficeOutline? {
    val paths = geometry.child("pathLst")?.children ?: return null
    val extents = transform?.child("ext")
    val guides = geometry.child("avLst")?.children.orEmpty() + geometry.child("gdLst")?.children.orEmpty()
    if (guides.size > 1024 || paths.size > 256 || paths.size * guides.size > 8192) return null
    val frames = mutableMapOf<Pair<Long, Long>, OfficeCoordinates>()
    val parts = mutableListOf<OfficeSegment>()
    for (path in paths) {
        if (path["fill"] == "none") continue
        val width = (path["w"] ?: extents?.get("cx"))?.toLongOrNull()?.takeIf { it > 0 } ?: return null
        val height = (path["h"] ?: extents?.get("cy"))?.toLongOrNull()?.takeIf { it > 0 } ?: return null
        val frame = frames.getOrPut(width to height) {
            OfficeCoordinates(width.toDouble(), height.toDouble()).also { place -> guides.forEach { place.define(it) } }
        }
        var x = 0.0
        var y = 0.0
        fun across(value: Double) = (100.0 * value / width).coerceIn(-500.0, 500.0)
        fun down(value: Double) = (100.0 * value / height).coerceIn(-500.0, 500.0)
        for (part in path.children) {
            if (parts.size >= OFFICE_OUTLINE_PARTS) return null
            if (part.name == "arcTo") {
                val radiusX = frame.value(part["wR"])?.takeIf { it > 0 } ?: return null
                val radiusY = frame.value(part["hR"])?.takeIf { it > 0 } ?: return null
                var start = (frame.value(part["stAng"]) ?: return null) % 21600000.0
                var sweep = (frame.value(part["swAng"]) ?: return null).coerceIn(-21600000.0, 21600000.0)
                // DrawingML measures the ray from the centre. Convert it to the ellipse's own angle,
                // splitting a full circle into arcs of at most half.
                fun angle(raw: Double): Double {
                    val rad = Math.toRadians(raw / 60000.0)
                    return atan2(radiusX * sin(rad), radiusY * cos(rad))
                }
                while (sweep != 0.0) {
                    val delta = sweep.coerceIn(-10800000.0, 10800000.0)
                    val from = angle(start)
                    val to = angle(start + delta)
                    x += radiusX * (cos(to) - cos(from))
                    y += radiusY * (sin(to) - sin(from))
                    parts += OfficeSegment.Arc(across(radiusX), down(radiusY), across(x), down(y), delta > 0)
                    start += delta
                    sweep -= delta
                }
                continue
            }
            val (command, size) = when (part.name) {
                "moveTo" -> 'M' to 1
                "lnTo" -> 'L' to 1
                "quadBezTo" -> 'Q' to 2
                "cubicBezTo" -> 'C' to 3
                "close" -> 'Z' to 0
                else -> return null
            }
            if (part.children.size != size) return null
            val points = mutableListOf<Pair<Double, Double>>()
            for (point in part.children) {
                x = frame.value(point["x"]) ?: return null
                y = frame.value(point["y"]) ?: return null
                points += across(x) to down(y)
            }
            when (command) {
                'M' -> parts += OfficeSegment.Move(points[0].first, points[0].second)
                'L' -> parts += OfficeSegment.Line(points[0].first, points[0].second)
                'Q' -> parts += OfficeSegment.Bend(points[0].first, points[0].second, points[1].first, points[1].second)
                'C' -> parts += OfficeSegment.Curve(
                    points[0].first, points[0].second, points[1].first, points[1].second,
                    points[2].first, points[2].second,
                )
                else -> parts += OfficeSegment.Close
            }
        }
    }
    val first = parts.firstOrNull() as? OfficeSegment.Move ?: return null
    return OfficeOutline(parts)
}

/**
 * Where an arc's ellipse is in the outline's box: its centre, its radii, and where it starts and how far it turns,
 * in degrees clockwise from three o'clock.
 */
internal data class OfficeArcPlace(
    val centerX: Double,
    val centerY: Double,
    val radiusX: Double,
    val radiusY: Double,
    val start: Double,
    val sweep: Double,
)

/** Resolves an arc that starts at (`fromX`, `fromY`) the way SVG does for an arc that is less than half a turn. */
internal fun officeArc(fromX: Double, fromY: Double, arc: OfficeSegment.Arc): OfficeArcPlace? {
    var radiusX = abs(arc.radiusX)
    var radiusY = abs(arc.radiusY)
    val halfX = (fromX - arc.x) / 2
    val halfY = (fromY - arc.y) / 2
    if (radiusX == 0.0 || radiusY == 0.0 || halfX == 0.0 && halfY == 0.0) return null
    val reach = halfX * halfX / (radiusX * radiusX) + halfY * halfY / (radiusY * radiusY)
    if (reach > 1) {
        val grow = sqrt(reach)
        radiusX *= grow
        radiusY *= grow
    }
    val below = radiusX * radiusX * halfY * halfY + radiusY * radiusY * halfX * halfX
    val above = radiusX * radiusX * radiusY * radiusY - below
    val coefficient = (if (arc.clockwise) 1.0 else -1.0) * sqrt((above / below).coerceAtLeast(0.0))
    val shiftX = coefficient * radiusX * halfY / radiusY
    val shiftY = -coefficient * radiusY * halfX / radiusX
    val startX = (halfX - shiftX) / radiusX
    val startY = (halfY - shiftY) / radiusY
    val endX = (-halfX - shiftX) / radiusX
    val endY = (-halfY - shiftY) / radiusY
    val start = Math.toDegrees(atan2(startY, startX))
    var sweep = Math.toDegrees(atan2(startX * endY - startY * endX, startX * endX + startY * endY))
    if (!arc.clockwise && sweep > 0) sweep -= 360.0
    if (arc.clockwise && sweep < 0) sweep += 360.0
    return OfficeArcPlace(fromX - halfX + shiftX, fromY - halfY + shiftY, radiusX, radiusY, start, sweep)
}

/**
 * One shape inside another, which a path gradient is drawn with: the boundary moved in by [x], [y] percent of the
 * box and scaled by [scaleX] and [scaleY].
 */
internal data class OfficeLayer(val rgb: String, val x: Double, val y: Double, val scaleX: Double, val scaleY: Double)

/** The shapes of a path gradient, the outermost first. Include both sides of each hard stop. */
internal fun officeLayers(contours: OfficeFill.Contours): List<OfficeLayer> {
    val values = contours.stops.mapIndexed { index, stop ->
        (stop.position ?: 100.0 * index / contours.stops.lastIndex) to stop.rgb
    }.sortedBy { it.first }
    val layers = mutableListOf<OfficeLayer>()
    fun layer(at: Double, rgb: String) {
        val fraction = 1 - at / 100
        layers += OfficeLayer(
            rgb,
            contours.left * fraction,
            contours.top * fraction,
            1 - (contours.left + contours.right) * fraction / 100,
            1 - (contours.top + contours.bottom) * fraction / 100,
        )
    }
    layer(100.0, values.last().second)
    for (index in values.lastIndex downTo 1) {
        val (from, outer) = values[index]
        val (to, inner) = values[index - 1]
        val steps = ((from - to) * 0.64).roundToInt().coerceAtLeast(1)
        for (step in 1..steps) {
            val t = step.toDouble() / steps
            layer(from + (to - from) * t, officeBlend(outer, inner, t))
        }
    }
    return layers
}

/** How a shape's geometry is turned: degrees clockwise, and whether it is mirrored either way. */
internal fun OfficeNode?.officeTurn(): OfficeTurn = OfficeTurn(
    degrees = (this?.get("rot")?.toLongOrNull() ?: 0L) % 21_600_000L / 60_000.0,
    flipHorizontal = this?.get("flipH") in setOf("1", "true"),
    flipVertical = this?.get("flipV") in setOf("1", "true"),
)
