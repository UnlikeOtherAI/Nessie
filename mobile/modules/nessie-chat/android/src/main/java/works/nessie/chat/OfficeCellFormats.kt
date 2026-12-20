package works.nessie.chat

import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.GregorianCalendar
import java.util.Locale
import java.util.TimeZone
import kotlin.math.roundToLong

/** XLSX dates are zone-free serials. Format data without executing a
 * workbook expression or passing arbitrary format strings to the runtime. */
internal class OfficeCellFormats(styles: OfficeNode?, private val from1904: Boolean) {
    private val formats = styles?.child("numFmts")?.children.orEmpty().associate {
        it["numFmtId"] to it["formatCode"].orEmpty().take(256)
    }
    private val indexes = styles?.child("cellXfs")?.children.orEmpty().map { it["numFmtId"] }
    private val locale = Locale.getDefault()
    private val currencyCode = Regex("""\[\$([^\]-]{1,8})(?:-[^\]]+)?\]""")
    private val numeric = Regex("""[0#]([.,]?[0#])+|[0#]""")
    private val symbol = Regex("""\p{Sc}""")
    private val quoted = Regex("\"[^\"]*\"")

    fun display(raw: String, index: Int?): String {
        val code = indexes.getOrNull(index ?: 0) ?: return raw
        if (raw.length > 64) return raw
        val value = raw.toDoubleOrNull()?.takeIf { it.isFinite() } ?: return raw
        val format = formats[code].orEmpty().substringBefore(';')
        val id = code.toIntOrNull() ?: return raw
        if (id == 0) return raw
        val pattern = currencyCode.replace(format, "").replace(quoted, "").lowercase(Locale.ROOT)
        if ("e+" in pattern || "e-" in pattern) return raw
        val date = id in 14..17 || id == 22 || pattern.contains('y') || pattern.contains('d')
        val time = id in 18..22 || id in 45..47 || pattern.contains('h') || pattern.contains("ss")
        if (date || time) {
            if (value < 0 || value >= 2_958_466 || !from1904 && value.toInt() == 60) return raw
            val zone = TimeZone.getTimeZone("UTC")
            val epoch = GregorianCalendar(zone).apply {
                clear()
                if (from1904) set(1904, Calendar.JANUARY, 1)
                else set(1899, Calendar.DECEMBER, if (value >= 61) 30 else 31)
            }
            val display = listOfNotNull("yyyy-MM-dd".takeIf { date },
                (if (pattern.contains("ss") || id in setOf(19, 21, 47)) "HH:mm:ss" else "HH:mm").takeIf { time })
            return SimpleDateFormat(display.joinToString(" "), locale).apply { timeZone = zone }
                .format(java.util.Date(epoch.timeInMillis + (value * 86_400_000.0).roundToLong()))
        }
        val currency = currencyCode.find(format)?.groupValues?.get(1)
            ?: symbol.find(format)?.value ?: "$".takeIf { id in 5..8 || id in setOf(42, 44) }
        val percent = id == 9 || id == 10 || '%' in format
        val digits = numeric.find(currencyCode.replace(format, ""))?.value
        val decimals = when {
            digits != null -> digits.substringAfter('.', "").length
            id in setOf(2, 4, 7, 8, 10, 39, 40, 43, 44) -> 2
            id in setOf(1, 3, 5, 6, 9, 37, 38, 41, 42) -> 0
            else -> return raw
        }
        val number = if (percent) NumberFormat.getPercentInstance(locale) else NumberFormat.getNumberInstance(locale)
        number.minimumFractionDigits = decimals.coerceAtMost(12)
        number.maximumFractionDigits = number.minimumFractionDigits
        number.isGroupingUsed = ',' in format || id in 3..8 || id in 37..44
        val rendered = number.format(value)
        return if (currency != null) "$currency $rendered" else rendered
    }
}
