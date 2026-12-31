package works.nessie.chat

import android.content.Context
import android.icu.text.CompactDecimalFormat
import android.icu.text.MeasureFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.text.format.DateFormat
import java.util.Date
import java.util.Locale

/** Dates and amounts as this phone writes them everywhere else, its 24-hour setting included. */
internal class HomeWidgetDeviceWords(private val context: Context, locale: Locale) : HomeWidgetWords(locale) {
    override fun time(date: Date): String =
        DateFormat.getTimeFormat(context).also { it.timeZone = zone }.format(date)

    override val dayPattern: String get() = DateFormat.getBestDateTimePattern(locale, "dMMM")

    override fun compact(number: Double): String =
        CompactDecimalFormat.getInstance(locale, CompactDecimalFormat.CompactStyle.SHORT)
            .also { it.maximumSignificantDigits = 3 }.format(number)

    override fun span(span: HomeWidgetSpan): String {
        val parts = listOf(
            span.days to MeasureUnit.DAY, span.hours to MeasureUnit.HOUR, span.minutes to MeasureUnit.MINUTE,
        ).filter { it.first > 0 }.map { Measure(it.first, it.second) }
        return MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.SHORT)
            .formatMeasures(*parts.toTypedArray())
    }

    companion object {
        fun of(context: Context) = HomeWidgetDeviceWords(context, context.resources.configuration.locales[0])
    }
}
