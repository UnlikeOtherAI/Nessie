package works.nessie.chat

import java.text.DateFormat
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Currency
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** A stretch of time as a widget says it: the largest unit, and minutes beside a few hours. */
internal data class HomeWidgetSpan(val days: Int = 0, val hours: Int = 0, val minutes: Int = 0)

/**
 * How dates and amounts are written in one language. What only Android knows, such as its 24-hour setting, is in
 * [HomeWidgetDeviceWords].
 */
internal open class HomeWidgetWords(val locale: Locale, val zone: TimeZone = TimeZone.getDefault()) {
    open fun time(date: Date): String =
        DateFormat.getTimeInstance(DateFormat.SHORT, locale).also { it.timeZone = zone }.format(date)

    /** A day and a short month in the order the language has them. */
    protected open val dayPattern: String get() = "d MMM"

    fun date(date: Date) = written(date, dayPattern)
    fun weekday(date: Date) = written(date, "EEEE")
    fun day(date: Date) = written(date, "d")

    private fun written(date: Date, pattern: String): String =
        SimpleDateFormat(pattern, locale).also { it.timeZone = zone }.format(date)

    fun number(number: Double, decimals: Int): String =
        NumberFormat.getNumberInstance(locale).also { it.maximumFractionDigits = decimals }.format(number)

    fun percent(share: Double): String =
        NumberFormat.getPercentInstance(locale).also { it.maximumFractionDigits = 0 }.format(share)

    fun currency(number: Double, code: String, decimals: Int): String = try {
        NumberFormat.getCurrencyInstance(locale).also {
            it.currency = Currency.getInstance(code)
            it.minimumFractionDigits = 0
            it.maximumFractionDigits = decimals
        }.format(number)
    } catch (_: IllegalArgumentException) {
        "${number(number, decimals)} $code"
    }

    open fun compact(number: Double): String = number(number, 1)

    open fun span(span: HomeWidgetSpan): String = listOf(span.days to "d", span.hours to "h", span.minutes to "min")
        .filter { it.first > 0 }.joinToString(" ") { "${it.first} ${it.second}" }
}
