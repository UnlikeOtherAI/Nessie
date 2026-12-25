package works.nessie.chat

import java.text.DateFormat
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.text.NumberFormat
import java.util.Currency
import java.util.TimeZone
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessieOption

/** Counted copy. The catalogue keeps one entry per plural form (`key_one`, `key_few`, `key_other`). */
internal object OrgWords {
    fun adminPlural(key: String, session: AdminSession, count: Int, vararg values: Pair<String, Any?>): String {
        val bound = arrayOf<Pair<String, Any?>>("count" to count, *values)
        for (candidate in listOf(key + "_" + form(session, count), key + "_other")) {
            val found = session.adminText(candidate, *bound)
            if (found != candidate) return found
        }
        return session.adminText(key, *bound)
    }

    private fun form(session: AdminSession, count: Int): String = when (session.page.copy.locale.language) {
        "cs" -> if (count == 1) "one" else if (count in 2..4) "few" else "other"
        "fr" -> if (count == 0 || count == 1) "one" else "other"
        else -> if (count == 1) "one" else "other"
    }

    /** A word that exists only for some codes; null when the catalogue has none for this one. */
    fun optional(key: String, found: String): String? = found.takeIf { it != key }
}

/** Dates, sizes and amounts in the person's language. */
internal object OrgFormat {
    fun moment(session: AdminSession, raw: String): String = session.page.copy.date(raw).ifEmpty { raw }

    fun day(session: AdminSession, raw: String): String = day(session, raw, TimeZone.getDefault())

    /** A day of the billing calendar, which is kept in UTC. */
    fun utcDay(session: AdminSession, raw: String): String = day(session, raw, TimeZone.getTimeZone("UTC"))

    private fun day(session: AdminSession, raw: String, zone: TimeZone): String {
        val value = parseTime(raw) ?: return raw
        return DateFormat.getDateInstance(DateFormat.MEDIUM, session.page.copy.locale)
            .apply { timeZone = zone }.format(value)
    }

    fun number(session: AdminSession, value: Double, digits: Int = 0): String =
        NumberFormat.getNumberInstance(session.page.copy.locale).apply { maximumFractionDigits = digits }.format(value)

    /** An exact decimal with the locale's grouping. No digit is added, dropped or rounded. */
    fun decimal(session: AdminSession, raw: String, minimumDigits: Int = 0): String {
        val parts = raw.removePrefix("-").split('.', limit = 2)
        val whole = parts[0].toBigIntegerOrNull() ?: return raw
        val locale = session.page.copy.locale
        val fraction = parts.getOrElse(1) { "" }.padEnd(minimumDigits, '0')
        val point = DecimalFormatSymbols.getInstance(locale).decimalSeparator
        return (if (raw.startsWith("-")) "-" else "") + NumberFormat.getIntegerInstance(locale).format(whole) +
            if (fraction.isEmpty()) "" else point + fraction
    }

    /** An exact amount with its currency where the locale puts it. */
    fun money(session: AdminSession, amount: String, currency: String): String {
        val format = NumberFormat.getCurrencyInstance(session.page.copy.locale)
        runCatching { Currency.getInstance(currency) }.getOrNull()?.let { format.currency = it }
        format.minimumFractionDigits = 0
        format.maximumFractionDigits = 0
        (format as? DecimalFormat)?.isDecimalSeparatorAlwaysShown = false
        return format.format(0L).replace("0", decimal(session, amount, 2))
    }

    fun timeZone(name: String): String = name.replace('_', ' ')

    /** [current] leads the list when this phone does not know it. */
    fun timeZones(current: String): List<String> {
        val known = TimeZone.getAvailableIDs().filter { '/' in it && !it.startsWith("Etc/") }.sorted() + "UTC"
        return if (current.isEmpty() || current in known) known else listOf(current) + known
    }
}

/** A number, or null when the field is absent or null. */
internal fun JSONObject.orgNumber(name: String): Double? = (opt(name) as? Number)?.toDouble()

internal fun JSONObject.orgStrings(name: String): List<String> {
    val entries = optJSONArray(name) ?: return emptyList()
    return (0 until entries.length()).mapNotNull { entries.opt(it) as? String }
}

internal fun orgBody(vararg fields: Pair<String, Any?>): JSONObject = JSONObject().apply {
    for ((name, value) in fields) {
        put(name, when (value) {
            null -> JSONObject.NULL
            is Collection<*> -> JSONArray(value)
            else -> value
        })
    }
}

internal val Throwable.orgCode: String get() = (this as? PageFailure)?.detail?.text("code").orEmpty()
internal val Throwable.orgStatus: Int get() = (this as? PageFailure)?.code?.removePrefix("HTTP_")?.toIntOrNull() ?: 0

/** What the server said about a refusal, else [fallback]. */
internal fun AdminSession.orgMessage(error: Throwable, fallback: String? = null): String {
    if (error is CancellationException) throw error
    val said = (error as? PageFailure)?.detail?.text("message").orEmpty()
    return said.ifEmpty { errorMessage(error, fallback) }
}

internal fun orgOptions(vararg entries: Pair<String, String>): List<NessieOption<String>> =
    entries.map { (value, title) -> NessieOption(value, title) }

/** The language billing copy is asked for in. */
internal fun AdminSession.orgBillingLocale(): String {
    val locale = page.copy.locale
    return when {
        locale.language == "en" && locale.country == "US" -> "en-US"
        locale.language in setOf("cs", "de", "es", "fr", "it") -> locale.language
        else -> "en-GB"
    }
}
