package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.math.BigDecimal
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone

// The decoded object has no member order, so composite values are read in the order a person writes them.
private val memberOrder = listOf("first", "middle", "last", "full", "line1", "line2", "city", "postal", "region",
    "country", "lat", "lng", "amount", "currency")
private val weekDays = listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun")

private fun JSONObject.members(): List<Pair<String, Any>> = keys().asSequence().toList()
    .sortedWith(compareBy({ memberOrder.indexOf(it).let { at -> if (at < 0) memberOrder.size else at } }, { it }))
    .filter { !isNull(it) }.map { it to get(it) }

internal fun recordNumber(value: Number): String =
    runCatching { BigDecimal(value.toString()).stripTrailingZeros().toPlainString() }.getOrDefault(value.toString())

/** One line, for rows and titles, and the text a field is edited as. */
internal fun recordFieldDisplay(value: Any?, field: JSONObject = JSONObject()): String = when (value) {
    null, JSONObject.NULL -> ""
    is JSONArray -> (0 until value.length()).map { recordFieldDisplay(value.opt(it), field) }
        .filter { it.isNotEmpty() }.joinToString(", ")
    is JSONObject -> value.clientsName().ifEmpty {
        val spaced = value.has("amount") || value.has("first") || value.has("last")
        value.members().map { recordFieldDisplay(it.second) }.filter { it.isNotEmpty() }
            .joinToString(if (spaced) " " else ", ")
    }
    is Number -> field.option(value) ?: recordNumber(value)
    else -> field.option(value) ?: value.toString()
}

private fun JSONObject.option(value: Any) = rows("options").firstOrNull { it.opt("value") == value }?.clientsLabel()
private fun JSONObject.clientsName() = text("displayName").ifEmpty {
    text("name").ifEmpty { text("label").ifEmpty { text("title") } }
}

internal fun PageSession.memberLabel(key: String): String =
    records("profiles.members.$key").let { if (it.endsWith("profiles.members.$key")) key else it }

/** The whole value in words, one member to a line, for a record's details and locked fields. */
internal fun PageSession.recordReadable(value: Any?, field: JSONObject = JSONObject(), depth: Int = 0): String {
    if (value == null || value == JSONObject.NULL) return if (depth == 0) "" else records("fields.emptyValue")
    if (value is JSONArray) {
        val lines = (0 until value.length()).map { recordReadable(value.opt(it), field, depth + 1) }
        return lines.joinToString(if (lines.any { '\n' in it }) "\n\n" else ", ")
    }
    field.option(value)?.let { return it }
    if (value is Boolean) return records(if (value) "yes" else "no")
    when (field.text("type")) {
        "date" -> return recordDate(value.toString(), time = false)
        "datetime" -> return recordDate(value.toString(), time = true)
    }
    if (value !is JSONObject) return recordFieldDisplay(value)
    if (value.has("weekly")) return recordHoursText(value)
    if (value.clientsName().isNotEmpty() || value.has("first") || value.has("last")) return recordFieldDisplay(value)
    if (depth >= 6) return records("profiles.nestedValue")
    return value.members().joinToString("\n") { (key, member) ->
        val text = recordReadable(member, depth = depth + 1)
        memberLabel(key) + (if ('\n' in text) ":\n" else ": ") + text
    }
}

internal fun recordDate(raw: String, time: Boolean): String {
    if (!time) {
        val utc = TimeZone.getTimeZone("UTC")
        val parser = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false; timeZone = utc }
        val date = runCatching { parser.parse(raw.take(10)) }.getOrNull() ?: return raw
        return DateFormat.getDateInstance(DateFormat.MEDIUM).apply { timeZone = utc }.format(date)
    }
    val date = parseTime(raw) ?: return raw
    return DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(date)
}

private fun clock(minute: Int) = String.format(Locale.ROOT, "%02d:%02d", minute % 1440 / 60, minute % 60)

private fun PageSession.dayText(day: JSONObject): String {
    val state = day.text("state")
    if (state != "intervals") return records("profiles.hours." + state.ifEmpty { "unknown" })
    return day.rows("intervals").joinToString(", ") {
        val overnight = it.optInt("endDayOffset") > 0 || it.optInt("end") == 1440
        clock(it.optInt("start")) + "–" + clock(it.optInt("end")) +
            if (overnight) " (" + records("profiles.hours.nextDay") + ")" else ""
    }
}

internal fun PageSession.recordHoursText(value: JSONObject): String {
    val zone = records("profiles.hours.timeZone") + ": " + value.text("timeZone")
    val week = weekDays.map { records("profiles.hours.days.$it") + ": " + dayText(value.obj("weekly").obj(it)) }
    val exceptions = value.rows("exceptions").map {
        recordDate(it.text("date"), time = false) + ": " + dayText(it.obj("hours"))
    }
    return (listOf(zone) + week + exceptions).joinToString("\n")
}

/** The facts a business or location row carries beside its name. */
internal fun PageSession.recordSummary(row: JSONObject, schema: JSONObject, kind: String, location: Boolean): String {
    val hidden = row.optJSONArray("redactedKeys")
    val redacted = (0 until (hidden?.length() ?: 0)).map { hidden?.optString(it) }.toSet()
    fun display(key: String): String {
        if (key in redacted) return ""
        val value = row.obj("values").opt(key)
        val first = (value as? JSONArray)?.opt(0) ?: value
        if (key == "last_activity_at") return (first as? String)?.let { recordDate(it, time = false) }.orEmpty()
        val field = schema.rows("fields").firstOrNull { it.text("key") == key } ?: JSONObject()
        return recordFieldDisplay(first, field)
    }
    val parts = when {
        location -> listOf("kind", "address", "phones", "nessie_owned_by").map(::display)
        kind == "businesses" -> listOf(listOf("website", "domains", "domain").map(::display)
            .firstOrNull { it.isNotEmpty() }.orEmpty()) +
            listOf("industry", "lifecycle_stage", "last_activity_at").map(::display)
        else -> emptyList()
    }
    return parts.filter { it.isNotEmpty() }.joinToString(" · ")
}

/** Why a CRM call failed, in the person's language. The server's own sentence is English and is never shown. */
internal fun PageSession.recordsFailure(error: Exception, fallback: String = "fields.failed"): String {
    val code = (error as? PageFailure)?.detail?.text("code").orEmpty()
    if (code.startsWith("CRM_")) {
        val message = records("fields.errors.$code")
        if (!message.endsWith("fields.errors.$code")) return message
    }
    return records(fallback)
}
