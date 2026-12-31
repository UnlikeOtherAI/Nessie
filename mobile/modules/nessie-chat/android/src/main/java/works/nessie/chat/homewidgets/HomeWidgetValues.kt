package works.nessie.chat

import java.text.ParseException
import java.text.ParsePosition
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs

/** One value a widget shows. */
internal sealed interface HomeWidgetScalar {
    data class Words(val text: String) : HomeWidgetScalar
    data class Amount(val value: Double) : HomeWidgetScalar
    data class Flag(val value: Boolean) : HomeWidgetScalar
    data object Nothing : HomeWidgetScalar

    val isThere: Boolean
        get() = when (this) {
            is Words -> text.isNotEmpty()
            is Amount -> value != 0.0
            is Flag -> value
            Nothing -> false
        }

    val number: Double?
        get() = when (this) {
            is Amount -> value
            is Words -> text.toDoubleOrNull()?.takeIf { it.isFinite() }
            is Flag, Nothing -> null
        }

    /** An instant, or a calendar day as this device counts it. */
    fun date(zone: TimeZone): Date? = when (this) {
        is Amount -> if (value > 0) Date((if (value > 1e11) value else value * 1000).toLong()) else null
        is Words -> instant(text, zone)
        is Flag, Nothing -> null
    }

    companion object {
        fun read(json: HomeWidgetJson): HomeWidgetScalar =
            json.text?.let(::Words) ?: json.flag?.let(::Flag) ?: json.number?.let(::Amount) ?: Nothing

        private fun instant(text: String, zone: TimeZone): Date? {
            if (text.length == 10) return parse(text, "yyyy-MM-dd", zone)
            if (text.length < 20 || text[10] != 'T') return null
            // A server may write any number of decimals; SimpleDateFormat reads them as milliseconds.
            val end = text.drop(19).dropWhile { it == '.' || it.isDigit() }
            val decimals = text.drop(19).takeWhile { it != 'Z' && it != '+' && it != '-' }.drop(1)
            val whole = parse(text.take(19) + end.replace("Z", "+00:00"), "yyyy-MM-dd'T'HH:mm:ssXXX", zone)
            return whole?.let { Date(it.time + (decimals.padEnd(3, '0').take(3).toLongOrNull() ?: 0)) }
        }

        private fun parse(text: String, pattern: String, zone: TimeZone): Date? = try {
            val place = ParsePosition(0)
            val reader = SimpleDateFormat(pattern, Locale.ROOT).also { it.timeZone = zone; it.isLenient = false }
            reader.parse(text, place)?.takeIf { place.index == text.length }
        } catch (_: ParseException) {
            null
        }
    }
}

/** What the server last gave for a widget, or the invented values of its design. */
internal class HomeWidgetContent(
    val fetchedAt: Long, val sources: Map<String, Source>,
    /** The answer of the server, to keep. Null for values that come from nowhere else. */
    val document: String? = null,
) {
    class Source(
        val values: Map<String, HomeWidgetScalar>, val rows: List<Map<String, HomeWidgetScalar>>, val failed: Boolean,
    )

    companion object {
        fun read(sources: HomeWidgetJson, fetchedAt: Long, document: String? = null) = HomeWidgetContent(
            fetchedAt, sources.fields.mapValues {
            val source = it.value
            Source(scalars(source["values"]), source["rows"].items.map(::scalars), source["error"].exists)
        }, document)

        /** An answer of the server, as it came or as it was kept. */
        fun read(answer: HomeWidgetJson): HomeWidgetContent? =
            HomeWidgetScalar.read(answer["fetchedAt"]).date(TimeZone.getDefault())
                ?.let { read(answer["sources"], it.time, answer.document) }

        private fun scalars(json: HomeWidgetJson) = json.fields.mapValues { HomeWidgetScalar.read(it.value) }
    }
}

/**
 * The moment a widget is drawn for. A Home Screen keeps a picture of it, so [nextChange] collects when the first of
 * the words that count time would read differently.
 */
internal class HomeWidgetClock(val now: Long) {
    var nextChange = Long.MAX_VALUE
        private set

    fun changesAt(time: Long) {
        if (time > now) nextChange = minOf(nextChange, time)
    }

    /**
     * How far away a moment is, rounded down: in steps of 5 minutes under an hour, a quarter under 6 hours, then in
     * whole hours and days. Null for less than 5 minutes.
     */
    fun span(moment: Long): HomeWidgetSpan? {
        val minutes = abs(moment - now) / MINUTE
        val step = if (minutes < 60) 5L else if (minutes < 6 * 60) 15L else if (minutes < DAY) 60L else DAY
        val shown = minutes / step * step
        // Before the moment the words change when less is left; after it, when more has passed.
        changesAt(if (moment > now) moment - shown * MINUTE + 1 else moment + (shown + step) * MINUTE)
        if (shown == 0L) return null
        if (shown >= DAY) return HomeWidgetSpan(days = (shown / DAY).toInt())
        return HomeWidgetSpan(hours = (shown / 60).toInt(), minutes = (shown % 60).toInt())
    }

    private companion object {
        const val MINUTE = 60_000L
        const val DAY = 24 * 60L
    }
}

/** The values as one part of the layout sees them: inside a list, `row` is the item being drawn. */
internal class HomeWidgetValues(
    private val content: HomeWidgetContent, private val clock: HomeWidgetClock, private val words: HomeWidgetWords,
    private val row: Map<String, HomeWidgetScalar>? = null,
) {
    fun at(row: Map<String, HomeWidgetScalar>) = HomeWidgetValues(content, clock, words, row)

    fun rows(source: String) = content.sources[source]?.rows.orEmpty()

    fun scalar(source: String, key: String?): HomeWidgetScalar? {
        if (source == "now") return HomeWidgetScalar.Amount(clock.now.toDouble())
        if (source == "row") return key?.let { row?.get(it) }
        val found = content.sources[source]?.takeIf { !it.failed } ?: return null
        val count = HomeWidgetScalar.Amount(found.rows.size.toDouble())
        return if (key == null) count else found.values[key] ?: count.takeIf { key == "count" }
    }

    /** `tickets.count`, or `!tickets.count` for the opposite. What could not be read is neither. */
    fun allows(condition: String?): Boolean {
        if (condition == null) return true
        val parts = condition.trimStart('!').split('.')
        val value = scalar(parts[0], parts.getOrNull(1)) ?: return false
        return value.isThere != condition.startsWith("!")
    }

    /** The words of a template: written ones, and values. */
    fun text(template: String): String = TEMPLATE.replace(template) { value(it) }

    fun upper(text: String) = text.uppercase(words.locale)
    fun percent(share: Float) = words.percent(share.toDouble())

    private fun value(match: MatchResult): String {
        val (source, key, format, argument) = match.destructured
        val value = scalar(source, key.ifEmpty { null }) ?: return UNKNOWN
        if (value == HomeWidgetScalar.Nothing) return ""
        date(value, format)?.let { return it }
        value.number?.let { amount(it, format, argument) }?.let { return it }
        return when (value) {
            is HomeWidgetScalar.Words -> if (format == "initials") initials(value.text) else value.text
            is HomeWidgetScalar.Amount -> words.number(value.value, 2)
            is HomeWidgetScalar.Flag -> if (value.value) "✓" else UNKNOWN
            HomeWidgetScalar.Nothing -> ""
        }
    }

    private fun date(value: HomeWidgetScalar, format: String): String? {
        if (format !in DATES) return null
        val date = value.date(words.zone) ?: return null
        return when (format) {
            "time" -> words.time(date)
            "date" -> words.date(date)
            "weekday" -> words.weekday(date)
            "day" -> words.day(date)
            else -> clock.span(date.time)?.let(words::span) ?: ("< " + words.span(HomeWidgetSpan(minutes = 5)))
        }
    }

    private fun amount(number: Double, format: String, argument: String): String? = when (format) {
        "number" -> words.number(number, 1)
        "compact" -> words.compact(number)
        // A share is written 0.4 by one source and 40 by another.
        "percent" -> words.percent(if (abs(number) <= 1) number else number / 100)
        "currency" -> words.currency(number, argument.ifEmpty { "EUR" }, if (abs(number) < 1000) 2 else 0)
        else -> null
    }

    private fun initials(name: String) =
        upper(name.split(' ').filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1) })

    /** How much of the whole is done, from 0 to 1. */
    fun fraction(value: String, total: String?): Float {
        val part = number(value) ?: return 0f
        if (total == null) return part.coerceIn(0.0, 1.0).toFloat()
        val whole = number(total)?.takeIf { it > 0 } ?: return 0f
        return (part / whole).coerceIn(0.0, 1.0).toFloat()
    }

    private fun number(template: String): Double? {
        val match = TEMPLATE.find(template) ?: return template.trim().toDoubleOrNull()
        return scalar(match.groupValues[1], match.groupValues[2].ifEmpty { null })?.number
    }

    private companion object {
        const val UNKNOWN = "–"
        val DATES = setOf("time", "date", "weekday", "day", "relative", "timer")
        val TEMPLATE = Regex(
            """\{\{\s*([a-zA-Z]\w*)(?:\.([a-zA-Z]\w*))?\s*(?:\|\s*([a-z]+)(?::([\w-]+))?\s*)?\}\}""",
        )
    }
}
