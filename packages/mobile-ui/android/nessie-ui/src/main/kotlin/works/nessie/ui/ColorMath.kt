package works.nessie.ui

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

/** The arithmetic behind the colour picker, the same as the web's (`@nessie/schemas`, colour.ts). */
object NessieColorMath {
    /** Hue in degrees, saturation and lightness from 0 to 1. */
    data class Hsl(val hue: Float, val saturation: Float, val lightness: Float)

    private val hexDigits = Regex("[0-9a-f]+")

    /** `#rgb` or `#rrggbb` as lower-case `#rrggbb`; null for anything else. The `#` may be left out. */
    fun normalise(value: String): String? {
        val digits = value.trim().lowercase().removePrefix("#")
        if (!hexDigits.matches(digits)) return null
        return when (digits.length) {
            3 -> "#" + digits.map { "$it$it" }.joinToString("")
            6 -> "#$digits"
            else -> null
        }
    }

    private fun channels(hex: String): List<Float> {
        val value = normalise(hex)?.drop(1)?.toInt(16) ?: 0
        return listOf(16, 8, 0).map { (value shr it and 0xFF) / 255f }
    }

    fun hsl(hex: String): Hsl {
        val (red, green, blue) = channels(hex)
        val high = maxOf(red, green, blue)
        val low = minOf(red, green, blue)
        val range = high - low
        val lightness = (high + low) / 2
        if (range <= 0f) return Hsl(0f, 0f, lightness)
        val saturation = range / (1 - abs(2 * lightness - 1))
        val sixth = when (high) {
            red -> ((green - blue) / range) % 6
            green -> (blue - red) / range + 2
            else -> (red - green) / range + 4
        }
        return Hsl((sixth * 60 + 360) % 360, min(1f, saturation), lightness)
    }

    fun hex(colour: Hsl): String {
        val chroma = (1 - abs(2 * colour.lightness - 1)) * colour.saturation
        val part = (colour.hue % 360) / 60
        val second = chroma * (1 - abs(part % 2 - 1))
        val base = colour.lightness - chroma / 2
        val rgb = when (part.toInt().coerceIn(0, 5)) {
            0 -> listOf(chroma, second, 0f)
            1 -> listOf(second, chroma, 0f)
            2 -> listOf(0f, chroma, second)
            3 -> listOf(0f, second, chroma)
            4 -> listOf(second, 0f, chroma)
            else -> listOf(chroma, 0f, second)
        }
        return "#" + rgb.joinToString("") {
            (min(1f, max(0f, it + base)) * 255).roundToInt().toString(16).padStart(2, '0')
        }
    }

    /** How far apart two colours are as text and its surface: 1 is none, 21 is black on white (WCAG). */
    fun contrast(first: String, second: String): Double {
        fun luminance(hex: String): Double {
            val linear = channels(hex).map {
                if (it <= 0.04045f) it / 12.92 else ((it + 0.055) / 1.055).pow(2.4)
            }
            return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
        }
        val one = luminance(first)
        val two = luminance(second)
        return (max(one, two) + 0.05) / (min(one, two) + 0.05)
    }
}
