package works.nessie.ui

import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import java.text.NumberFormat
import java.util.Locale
import kotlin.math.max
import kotlin.math.round

private const val MINUTE = 60
private const val HOUR = 3600
private const val STEPS = 20

/** The speeds a person can choose, slowest first. */
internal val mediaSpeeds = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f)

private fun wholeSeconds(seconds: Double): Int = if (seconds.isFinite()) max(seconds.toInt(), 0) else 0

/** A length or a position as a clock: `0:07`, `12:05`, `1:02:03`. */
internal fun mediaTime(seconds: Double): String {
    val whole = wholeSeconds(seconds)
    val minutes = whole / MINUTE % MINUTE
    val rest = (whole % MINUTE).toString().padStart(2, '0')
    return if (whole < HOUR) "$minutes:$rest" else "${whole / HOUR}:${minutes.toString().padStart(2, '0')}:$rest"
}

/** A position kept inside a recording. A length that is not known yet holds it at the start. */
internal fun mediaPosition(seconds: Double, length: Double): Double =
    if (seconds.isFinite() && length.isFinite() && length > 0) seconds.coerceIn(0.0, length) else 0.0

/** The share of a recording already played, from 0 to 1. */
internal fun mediaFraction(position: Double, length: Double): Float =
    if (length > 0) (mediaPosition(position, length) / length).toFloat() else 0f

/** The position under a finger on a track of this width. */
internal fun mediaPositionAt(across: Float, width: Float, length: Double): Double =
    if (width > 0) mediaPosition(across / width * length, length) else 0.0

/** How far one step of a screen reader moves: five seconds, or a twentieth of a long recording. */
internal fun mediaStep(length: Double): Double = if (length.isFinite()) max(5.0, round(length / STEPS)) else 5.0

/** `1.25×`, with the decimal mark of the person's language. */
internal fun mediaSpeedText(speed: Float, locale: Locale): String =
    NumberFormat.getNumberInstance(locale).apply { maximumFractionDigits = 2 }.format(speed) + "×"

/** A clock in words, for a screen reader: `1 minute, 5 seconds`. */
internal fun mediaSpokenTime(seconds: Double, locale: Locale): String {
    val whole = wholeSeconds(seconds)
    val parts = listOf(
        Measure(whole / HOUR, MeasureUnit.HOUR),
        Measure(whole / MINUTE % MINUTE, MeasureUnit.MINUTE),
        Measure(whole % MINUTE, MeasureUnit.SECOND),
    )
    val said = parts.filter { it.number.toInt() > 0 }.ifEmpty { parts.takeLast(1) }
    return MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.WIDE).formatMeasures(*said.toTypedArray())
}
