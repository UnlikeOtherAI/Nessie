package works.nessie.ui

import androidx.compose.ui.graphics.Color
import kotlin.math.max
import kotlin.math.min

/** A colour as a drawing writes it: a name, `#rgb`, `rgb()` or `hsl()`, with or without transparency. */
internal object VectorColors {
    /** Null for words that are no colour. `currentColor` is the caller's to resolve. */
    fun read(words: String): Color? {
        val text = words.trim().lowercase()
        if (text == "transparent") return Color.Transparent
        if (text.startsWith("#")) return hex(text.drop(1))
        vectorColorNames[text]?.let { return hex(it) }
        if (!text.endsWith(")") || '(' !in text) return null
        val parts = text.substringAfter('(').dropLast(1).split(',', '/', ' ', '\n', '\t').filter { it.isNotEmpty() }
        if (parts.size !in 3..4) return null
        val alpha = if (parts.size == 4) share(parts[3], 1f) ?: return null else 1f
        return when (text.substringBefore('(')) {
            "rgb", "rgba" -> Color(
                share(parts[0], 255f) ?: return null, share(parts[1], 255f) ?: return null,
                share(parts[2], 255f) ?: return null, alpha,
            )
            "hsl", "hsla" -> hsl(
                parts[0].removeSuffix("deg").toFloatOrNull()?.takeIf { it.isFinite() } ?: return null,
                share(parts[1], 100f) ?: return null, share(parts[2], 100f) ?: return null, alpha,
            )
            else -> null
        }
    }

    /** A part between nothing and all: `50%`, or a number out of [whole]. */
    private fun share(text: String, whole: Float): Float? {
        val percent = text.endsWith("%")
        val value = text.removeSuffix("%").toFloatOrNull()?.takeIf { it.isFinite() } ?: return null
        return (value / if (percent) 100f else whole).coerceIn(0f, 1f)
    }

    private fun hex(digits: String): Color? {
        val full = if (digits.length < 5) digits.map { "$it$it" }.joinToString("") else digits
        val value = full.toLongOrNull(16)
        return when {
            value == null || value < 0 -> null
            full.length == 6 -> Color((value or 0xff000000).toInt())
            full.length == 8 -> Color((value shr 8 or (value and 0xff shl 24)).toInt())
            else -> null
        }
    }

    private fun hsl(hue: Float, saturation: Float, lightness: Float, alpha: Float): Color {
        val turn = (hue % 360 + 360) % 360 / 30
        val reach = saturation * min(lightness, 1 - lightness)
        fun channel(offset: Int): Float {
            val place = (offset + turn) % 12
            return (lightness - reach * max(-1f, min(min(place - 3, 9 - place), 1f))).coerceIn(0f, 1f)
        }
        return Color(channel(0), channel(8), channel(4), alpha)
    }
}

internal fun Color.faded(opacity: Float): Color = copy(alpha = alpha * opacity.coerceIn(0f, 1f))
