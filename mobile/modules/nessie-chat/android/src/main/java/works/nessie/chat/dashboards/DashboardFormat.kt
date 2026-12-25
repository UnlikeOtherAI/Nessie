package works.nessie.chat

import android.icu.text.CompactDecimalFormat
import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import java.text.NumberFormat
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.util.Currency
import java.util.Locale

// The closed `NumberFormat` shapes and the freshness mark's own words, in the reader's language.

private fun NumberFormat.upTo(digits: Int): NumberFormat = apply {
    minimumFractionDigits = 0
    maximumFractionDigits = digits
}

internal fun PageSession.dashboardNumberText(value: Double, format: DashboardNumberFormat? = null): String {
    val locale = copy.locale
    if (format == null) return NumberFormat.getNumberInstance(locale).upTo(2).format(value)
    return when (format.kind) {
        "currency" -> {
            val money = NumberFormat.getCurrencyInstance(locale)
            money.currency = Currency.getInstance(format.currency ?: "USD")
            money.upTo(format.precision ?: 0).format(value)
        }
        "percent" -> NumberFormat.getPercentInstance(locale).upTo(format.precision ?: 1).format(value)
        "compact_number" -> {
            val compact = CompactDecimalFormat.getInstance(locale, CompactDecimalFormat.CompactStyle.SHORT)
            compact.maximumFractionDigits = format.precision ?: 1
            compact.format(value)
        }
        "duration" -> dashboardDuration(value, format.unit, locale)
        "bytes" -> dashboardBytes(value, locale)
        else -> {
            val number = NumberFormat.getNumberInstance(locale).upTo(format.precision ?: 2).format(value)
            if (format.unit.isNullOrEmpty()) number else "$number ${format.unit}"
        }
    }
}

/** A number where space is short: the widget's own format, shortened once the axis reaches ten thousand. */
internal fun PageSession.dashboardAxisNumber(value: Double, format: DashboardNumberFormat?, scale: Double): String {
    val plain = format == null || format.kind in setOf("number", "compact_number") && format.unit.isNullOrEmpty()
    if (kotlin.math.abs(scale) < 10_000 || !plain) return dashboardNumberText(value, format)
    val compact = CompactDecimalFormat.getInstance(copy.locale, CompactDecimalFormat.CompactStyle.SHORT)
    compact.maximumFractionDigits = 1
    return compact.format(value)
}

private fun dashboardDuration(value: Double, unit: String?, locale: Locale): String {
    val seconds = when (unit) {
        "h" -> value * 3600
        "m" -> value * 60
        else -> value
    }
    val (amount, measure, digits) = when {
        seconds < 1 -> Triple(seconds * 1000, MeasureUnit.MILLISECOND, 0)
        seconds < 60 -> Triple(seconds, MeasureUnit.SECOND, 1)
        seconds < 3600 -> Triple(seconds / 60, MeasureUnit.MINUTE, 0)
        seconds < 86400 -> Triple(seconds / 3600, MeasureUnit.HOUR, 1)
        else -> Triple(seconds / 86400, MeasureUnit.DAY, 1)
    }
    val numbers = android.icu.text.NumberFormat.getInstance(locale)
    numbers.maximumFractionDigits = digits
    return MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.SHORT, numbers)
        .format(Measure(amount, measure))
}

private fun dashboardBytes(value: Double, locale: Locale): String {
    val units = listOf("B", "KB", "MB", "GB", "TB")
    var size = value
    var unit = 0
    while (size >= 1024 && unit < units.lastIndex) {
        size /= 1024
        unit++
    }
    val digits = if (size < 10 && unit > 0) 1 else 0
    return "${NumberFormat.getNumberInstance(locale).upTo(digits).format(size)} ${units[unit]}"
}

/** An empty cell is a dash and is never read as zero. A date column reads as a date. */
internal fun PageSession.dashboardCellText(
    value: Any?, format: DashboardNumberFormat? = null, type: String = "",
): String = when (value) {
    is Number -> dashboardNumberText(value.toDouble(), format)
    is Boolean -> if (value) dashboards("yes") else dashboards("no")
    is String -> if (type == "datetime") dashboardMoment(value) else value
    else -> "—"
}

internal fun dashboardDate(iso: String): ZonedDateTime? {
    val zone = ZoneId.systemDefault()
    return try {
        if (iso.length == 10) LocalDate.parse(iso).atStartOfDay(zone)
        else OffsetDateTime.parse(iso).atZoneSameInstant(zone)
    } catch (error: DateTimeParseException) {
        // Not a date: the caller shows the text as it is.
        null
    }
}

private fun ZonedDateTime.pattern(skeleton: String, locale: Locale): String =
    format(DateTimeFormatter.ofPattern(android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton), locale))

internal fun PageSession.dashboardMoment(iso: String): String {
    val date = dashboardDate(iso) ?: return iso
    val year = if (date.year == ZonedDateTime.now().year) "" else "y"
    return date.pattern("dMMMjm$year", copy.locale)
}

/** A time axis label: the day, or the text itself where it is no date. */
internal fun PageSession.dashboardAxisText(value: Any?): String {
    val text = value as? String ?: return dashboardPlain(value) ?: "—"
    return dashboardDate(text)?.pattern("dMMM", copy.locale) ?: text
}

internal fun PageSession.dashboardAgo(iso: String?): String {
    if (iso == null) return dashboards("relative_never")
    val date = dashboardDate(iso) ?: return dashboards("relative_unknown")
    val seconds = Duration.between(date.toInstant(), Instant.now()).seconds
    if (seconds < 30) return dashboards("relative_justNow")
    val relative = android.icu.text.RelativeDateTimeFormatter.getInstance(
        android.icu.util.ULocale.forLocale(copy.locale),
        null,
        android.icu.text.RelativeDateTimeFormatter.Style.SHORT,
        android.icu.text.DisplayContext.CAPITALIZATION_NONE,
    )
    fun ago(amount: Long, unit: android.icu.text.RelativeDateTimeFormatter.RelativeUnit) = relative.format(
        amount.toDouble(), android.icu.text.RelativeDateTimeFormatter.Direction.LAST, unit,
    )
    return when {
        seconds < 3600 -> ago(maxOf(1, seconds / 60), android.icu.text.RelativeDateTimeFormatter.RelativeUnit.MINUTES)
        seconds < 86400 -> ago(seconds / 3600, android.icu.text.RelativeDateTimeFormatter.RelativeUnit.HOURS)
        seconds < 172800 -> dashboards("relative_yesterday", "time" to date.pattern("jm", copy.locale))
        else -> date.pattern("dMMM", copy.locale)
    }
}
