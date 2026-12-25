package works.nessie.chat

import android.text.format.DateFormat
import java.text.DecimalFormatSymbols
import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** A UTC instant as the wire writes it; `parseTime` reads one back. */
internal fun tableInstantString(date: Date): String = wireTime(date)

// How a cell's value reads (`cell-format.ts` on the web). Reading a typed
// figure into a number is a structural check on data, the same one an import makes.

/** A `YYYY-MM-DD` cell as a calendar day, never shifted by the reader's time zone. */
internal fun tableCalendarDay(raw: String): Date? {
    val parts = raw.split("-")
    if (parts.size != 3) return null
    val year = parts[0].toIntOrNull() ?: return null
    val month = parts[1].toIntOrNull() ?: return null
    val day = parts[2].toIntOrNull() ?: return null
    if (month !in 1..12 || day !in 1..31) return null
    val format = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply {
        isLenient = false
        timeZone = TimeZone.getTimeZone("UTC")
    }
    // The thirty-first of a short month is no day.
    return runCatching { format.parse(raw) }.getOrNull()
}

/** Formatters are made once per language and shape; a list draws hundreds of cells. */
internal object TableFormats {
    private const val PLAIN = -1
    private val numbers = HashMap<String, NumberFormat>()
    private val dates = HashMap<String, SimpleDateFormat>()

    @Synchronized
    fun figure(value: Double, locale: Locale, scale: Int? = null): String {
        val key = locale.toLanguageTag() + ":" + (scale ?: PLAIN)
        val format = numbers.getOrPut(key) {
            NumberFormat.getNumberInstance(locale).apply {
                if (scale != null) {
                    minimumFractionDigits = scale
                    maximumFractionDigits = scale
                } else maximumFractionDigits = 10
            }
        }
        return format.format(value)
    }

    /** A count, "4,340", in the reader's own digits and separators. */
    @Synchronized
    fun count(value: Int, locale: Locale): String = figure(value.toDouble(), locale)

    /** "12 November", with the year only when it is not this one. */
    @Synchronized
    fun day(date: Date, locale: Locale, year: Boolean): String =
        pattern(if (year) "yMMMMd" else "MMMMd", locale).format(date)

    /** "12 Nov 2026", as a date cell reads on the web: a column of days may span years. */
    @Synchronized
    fun cellDay(date: Date, locale: Locale): String = pattern("yMMMd", locale).format(date)

    /** A day and a time of day. */
    @Synchronized
    fun moment(date: Date, locale: Locale): String = pattern("yMMMdjmm", locale).format(date)

    private fun pattern(skeleton: String, locale: Locale): SimpleDateFormat {
        val key = locale.toLanguageTag() + ":" + skeleton
        return dates.getOrPut(key) { SimpleDateFormat(DateFormat.getBestDateTimePattern(locale, skeleton), locale) }
    }

    /** The reader's decimal mark and group mark. */
    @Synchronized
    fun separators(locale: Locale): Pair<Char, Char> {
        val symbols = DecimalFormatSymbols.getInstance(locale)
        return symbols.decimalSeparator to symbols.groupingSeparator
    }
}

/** A unit that is one symbol (£, $, €) goes before the figure; a word or % goes after it. */
internal fun tableUnitGoesBefore(unit: String): Boolean {
    if (unit.codePointCount(0, unit.length) != 1) return false
    val scalar = unit.codePointAt(0)
    return !Character.isLetter(scalar) && !Character.isDigit(scalar) && scalar != '%'.code
        && !Character.isWhitespace(scalar)
}

internal fun tableWithUnit(figure: String, unit: String?): String {
    if (unit.isNullOrEmpty()) return figure
    if (tableUnitGoesBefore(unit)) {
        return if (figure.startsWith("-")) "-" + unit + figure.drop(1) else unit + figure
    }
    return if (unit == "%") "$figure%" else "$figure $unit"
}

/** The value a decimal or a whole number holds: a decimal is always served as a string. */
internal fun tableFigureOf(cell: TableCell): Double? = when (cell) {
    is TableCell.Figure -> cell.value
    is TableCell.Text -> cell.value.toDoubleOrNull()
    else -> null
}

/** A figure with no exponent and no decimal mark when it is whole. */
internal fun tablePlainFigure(value: Double): String =
    if (value == Math.rint(value) && Math.abs(value) < 1e15) String.format(Locale.ROOT, "%.0f", value) else "$value"

/** A choice's label for its code; the code itself when the choice has gone. */
internal fun tableChoiceLabel(style: TableColumnStyle, code: String): String =
    style.choices.firstOrNull { it.code == code }?.label ?: code

/** The text a cell shows. An empty cell is empty, never "null". */
internal fun tableFormatCell(
    style: TableColumnStyle, cell: TableCell, locale: Locale, yes: String, noWord: String,
): String = when {
    cell is TableCell.Empty || (cell is TableCell.Text && cell.value.isEmpty()) -> ""
    style.type == TableColumnType.DECIMAL -> withUnit(cell, locale, style.scale, style.unit)
    style.type == TableColumnType.INTEGER -> withUnit(cell, locale, 0, style.unit)
    // A value that is neither yes nor no reads as written, never as "No".
    style.type == TableColumnType.BOOLEAN -> cell.isOn?.let { if (it) yes else noWord } ?: tableCellText(cell)
    style.type == TableColumnType.DATE ->
        tableCalendarDay(cell.text ?: "")?.let { TableFormats.cellDay(it, locale) } ?: tableCellText(cell)
    style.type == TableColumnType.INSTANT ->
        cell.text?.let(::parseTime)?.let { TableFormats.moment(it, locale) } ?: tableCellText(cell)
    style.type == TableColumnType.CHOICE -> tableChoiceLabel(style, tableCellText(cell))
    else -> tableCellText(cell)
}

private fun withUnit(cell: TableCell, locale: Locale, scale: Int?, unit: String?): String {
    val figure = tableFigureOf(cell) ?: return tableCellText(cell)
    return tableWithUnit(TableFormats.figure(figure, locale, scale), unit)
}

/** A cell as plain text: what a list, a sentence or a comparison reads. */
internal fun tableCellText(cell: TableCell): String = when (cell) {
    is TableCell.Text -> cell.value
    is TableCell.Figure -> tablePlainFigure(cell.value)
    is TableCell.Flag -> if (cell.value) "true" else "false"
    is TableCell.Empty -> ""
}

/** Take the column's unit off either end of what was typed. */
internal fun tableStripUnit(text: String, unit: String?): String {
    if (unit.isNullOrEmpty()) return text
    var out = text
    if (out.startsWith(unit)) {
        out = out.drop(unit.length)
    } else if (out.startsWith("-$unit")) {
        out = "-" + out.drop(unit.length + 1)
    }
    if (out.endsWith(unit)) out = out.dropLast(unit.length)
    return out.trim()
}

/** `-12`, `-12.5` or `-.5`, and nothing else. */
internal fun tableIsFigure(text: String): Boolean {
    var digits = 0
    var dots = 0
    text.forEachIndexed { index, mark ->
        if (mark == '-' && index == 0) return@forEachIndexed
        if (mark == '.') {
            dots += 1
            return@forEachIndexed
        }
        if (mark !in '0'..'9' || dots > 1) return false
        digits += 1
    }
    return digits > 0 && dots <= 1
}

/** A typed figure as a plain decimal string ("1234.5"), whatever the reader's separators: the
 * locale's decimal mark is the decimal point, its group mark and spaces are dropped. Where the
 * locale's mark is a comma and only a point was typed, the point is the decimal point, as people
 * paste figures. Null when it is not a figure. */
internal fun tableNormaliseFigure(text: String, locale: Locale): String? {
    val (decimal, group) = TableFormats.separators(locale)
    var figure = text.filter { !Character.isWhitespace(it) && it != '\'' }
    if (decimal != '.' && !figure.contains(decimal) && figure.count { it == '.' } == 1) {
        figure = figure.replace('.', decimal)
    }
    if (group != decimal) figure = figure.replace(group.toString(), "")
    if (decimal != '.') figure = figure.replace(decimal, '.')
    if (figure.startsWith("+")) figure = figure.drop(1)
    if (!tableIsFigure(figure)) return null
    return if (figure.endsWith(".")) figure.dropLast(1) else figure
}
