package works.nessie.chat

import kotlin.math.roundToInt

internal data class SlideStop(val rgb: String, val position: Double?)
internal data class SlideFill(val css: String = "", val contours: SlideContours? = null)
internal data class SlideContours(
    val shape: Boolean, val left: Double, val top: Double, val right: Double, val bottom: Double,
    val stops: List<SlideStop>,
)

private const val rectangle = "M0 0H100V100H0Z"

// All coordinates below are in a 100 x 100 viewBox. Never pass document
// markup, path data, identifiers, or arbitrary style values to the browser.
private fun outline(properties: OfficeNode?): String? {
    val custom = properties?.child("custGeom")
    if (custom != null) return customOutline(custom)
    return when (properties?.child("prstGeom")?.get("prst")) {
        "ellipse" -> "M0 50A50 50 0 1 0 100 50A50 50 0 1 0 0 50Z"
        "roundRect" -> "M16 0H84Q100 0 100 16V84Q100 100 84 100H16Q0 100 0 84V16Q0 0 16 0Z"
        "rightArrow" -> "M0 25H50V0L100 50L50 100V75H0Z"
        "leftArrow" -> "M100 25H50V0L0 50L50 100V75H100Z"
        "upArrow" -> "M25 100V50H0L50 0L100 50H75V100Z"
        "downArrow" -> "M25 0V50H0L50 100L100 50H75V0Z"
        "leftRightArrow" -> "M0 50L25 0V25H75V0L100 50L75 100V75H25V100Z"
        "upDownArrow" -> "M50 0L100 25H75V75H100L50 100L0 75H25V25H0Z"
        "triangle" -> "M0 100L50 0L100 100Z"
        "rtTriangle" -> "M0 0L100 100H0Z"
        "diamond", "flowChartDecision" -> "M50 0L100 50L50 100L0 50Z"
        "chevron" -> "M0 0H75L100 50L75 100H0L25 50Z"
        "hexagon" -> "M25 0H75L100 50L75 100H25L0 50Z"
        "parallelogram" -> "M25 0H100L75 100H0Z"
        "trapezoid" -> "M20 0H80L100 100H0Z"
        "pentagon" -> "M50 0L100 38L81 100H19L0 38Z"
        "star5" -> "M50 0L62 38H100L69 61L81 100L50 76L19 100L31 61L0 38H38Z"
        "plus" -> "M35 0H65V35H100V65H65V100H35V65H0V35H35Z"
        "line", "straightConnector1" -> null
        else -> rectangle
    }
}

private fun customOutline(geometry: OfficeNode): String? {
    val paths = geometry.child("pathLst")?.children ?: return null
    val d = StringBuilder()
    for (path in paths) {
        if (path["fill"] == "none") continue
        val width = path["w"]?.toLongOrNull()?.takeIf { it > 0 } ?: return null
        val height = path["h"]?.toLongOrNull()?.takeIf { it > 0 } ?: return null
        for (part in path.children) {
            val (command, size) = when (part.name) {
                "moveTo" -> 'M' to 1
                "lnTo" -> 'L' to 1
                "quadBezTo" -> 'Q' to 2
                "cubicBezTo" -> 'C' to 3
                "close" -> 'Z' to 0
                else -> return null
            }
            if (part.children.size != size || d.length > 32_000) return null
            d.append(command)
            for (point in part.children) {
                val x = point["x"]?.toLongOrNull() ?: return null
                val y = point["y"]?.toLongOrNull() ?: return null
                d.append((100.0 * x / width).coerceIn(-500.0, 500.0)).append(' ')
                d.append((100.0 * y / height).coerceIn(-500.0, 500.0)).append(' ')
            }
        }
    }
    return d.toString().takeIf { it.startsWith('M') }
}

// Draw the fill behind the text. Clipping the text box itself would cut off
// labels that extend past a chevron or other non-rectangular silhouette.
internal fun slidePaint(
    id: Int, properties: OfficeNode?, transform: OfficeNode?, fill: SlideFill,
): String {
    val shape = outline(properties) ?: return ""
    val contours = fill.contours
    if (contours == null && fill.css.isEmpty()) return ""
    val rotation = (transform?.get("rot")?.toLongOrNull() ?: 0L) % 21_600_000L / 60_000.0
    val x = if (transform?.get("flipH") in setOf("1", "true")) -1 else 1
    val y = if (transform?.get("flipV") in setOf("1", "true")) -1 else 1
    val layer = "position:absolute;inset:0;z-index:-1;transform:rotate(${rotation}deg) scale($x,$y);"
    val clip = "slideClip$id"
    val definition = "<clipPath id='$clip' clipPathUnits='objectBoundingBox'>" +
        "<path transform='scale(.01)' d='$shape'/></clipPath>"
    if (contours == null) {
        val mask = if (shape == rectangle) "" else "clip-path:url(#$clip);"
        val defs = if (mask.isEmpty()) "" else "<svg width='0' height='0'><defs>$definition</defs></svg>"
        return "$defs<div aria-hidden='true' style='$layer$mask${fill.css}'></div>"
    }
    val boundary = if (contours.shape) shape else rectangle
    return buildString {
        append("<svg aria-hidden='true' viewBox='0 0 100 100' preserveAspectRatio='none' ")
        append("style='${layer}width:100%;height:100%'>")
        append("<defs><path id='outline$id' d='$boundary'/><clipPath id='$clip'><path d='$shape'/></clipPath></defs>")
        append("<g clip-path='url(#$clip)'>")
        contours.draw { color, dx, dy, sx, sy ->
            append("<use href='#outline$id' transform='translate($dx $dy) scale($sx $sy)' fill='#$color'/>")
        }
        append("</g></svg>")
    }
}

// A path gradient follows the silhouette or the rectangle, shrinking from
// its outer edge to fillToRect. Include both sides of each hard stop.
private fun SlideContours.draw(paint: (String, Double, Double, Double, Double) -> Unit) {
    val values = stops.mapIndexed { i, stop ->
        (stop.position ?: (100.0 * i / stops.lastIndex)) to stop.rgb
    }.sortedBy { it.first }
    fun layer(at: Double, color: String) {
        val fraction = 1 - at / 100
        paint(color, left * fraction, top * fraction,
            1 - (left + right) * fraction / 100, 1 - (top + bottom) * fraction / 100)
    }
    layer(100.0, values.last().second)
    for (i in values.lastIndex downTo 1) {
        val (from, a) = values[i]
        val (to, b) = values[i - 1]
        val steps = ((from - to) * 0.64).roundToInt().coerceAtLeast(1)
        for (step in 1..steps) {
            val t = step.toDouble() / steps
            val rgb = (0..4 step 2).joinToString("") { offset ->
                val start = a.substring(offset, offset + 2).toInt(16)
                val end = b.substring(offset, offset + 2).toInt(16)
                (start + t * (end - start)).roundToInt().toString(16).padStart(2, '0')
            }
            layer(from + (to - from) * t, rgb)
        }
    }
}
