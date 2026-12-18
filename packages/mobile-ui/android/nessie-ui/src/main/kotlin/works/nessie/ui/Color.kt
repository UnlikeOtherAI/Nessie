package works.nessie.ui

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance

private val hexDigits = Regex("^[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$")
private val rgbCall = Regex("^rgba?\\(([^)]+)\\)$")
private const val HEX = 16
private const val CHANNEL_MAX = 255
private const val SHORT_HEX_LENGTH = 4
private const val LONG_HEX_LENGTH = 8

/** A surface brighter than this needs dark ink; a darker one needs light ink. */
private const val DARK_SURFACE_LUMINANCE = 0.179f

/** Reads the colours a host passes as CSS strings. */
object NessieColor {
    /** The colour of `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()` or `rgba()`; null for anything else. */
    fun css(css: String): Color? {
        val text = css.trim()
        if (text.startsWith("#")) {
            val raw = text.drop(1)
            val hex = if (raw.length <= SHORT_HEX_LENGTH) raw.map { "$it$it" }.joinToString("") else raw
            if (!hexDigits.matches(hex)) return null
            val part = { at: Int -> hex.substring(at, at + 2).toInt(HEX) }
            return Color(part(0), part(2), part(4), if (hex.length == LONG_HEX_LENGTH) part(6) else CHANNEL_MAX)
        }
        val numbers = rgbCall.matchEntire(text)?.groupValues?.get(1)?.split(",")?.map { it.trim().toFloatOrNull() }
        if (numbers == null || numbers.size < 3 || numbers.any { it == null }) return null
        val unit = { at: Int -> ((numbers[at] ?: 0f) / CHANNEL_MAX).coerceIn(0f, 1f) }
        return Color(unit(0), unit(1), unit(2), (numbers.getOrNull(3) ?: 1f).coerceIn(0f, 1f))
    }

    /** Whether a surface of this colour needs light ink (`true`) or dark ink (`false`); null when it is no colour. */
    fun isDarkSurface(css: String): Boolean? = css(css)?.let { it.luminance() <= DARK_SURFACE_LUMINANCE }
}

/**
 * A copy with some roles replaced by a host's CSS colours. A value that is not a colour changes nothing.
 * A new `Surface` also decides whether system controls draw light or dark.
 */
fun NessiePalette.applying(css: Map<NessieColorRole, String>): NessiePalette {
    var copy = this
    for ((role, value) in css) {
        val color = NessieColor.css(value) ?: continue
        copy = copy.replacing(role, color)
        if (role == NessieColorRole.Surface) copy = copy.copy(isDark = color.luminance() <= DARK_SURFACE_LUMINANCE)
    }
    return copy
}
