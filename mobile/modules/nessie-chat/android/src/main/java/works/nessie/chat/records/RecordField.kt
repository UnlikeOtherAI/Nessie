package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONArray
import org.json.JSONObject
import java.util.Currency
import java.util.Locale
import works.nessie.ui.*

private val composites = listOf("personal_name", "currency", "location")
private val structured = composites + listOf("hours", "json", "reference")

/** One field with its name, help and refusal, as the control a person expects for its type. */
@Composable
internal fun RecordFormField(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope,
    field: JSONObject, value: Any?, locked: Boolean, restricted: Boolean, error: String?, change: (Any?) -> Unit,
) {
    val label = session.fieldLabel(field)
    val help = if (restricted) null else session.fieldHelp(field, locked)
    if (restricted || locked) {
        val shown = if (restricted) session.records("fields.restricted")
            else session.recordReadable(value, field).ifEmpty { session.records("fields.emptyValue") }
        NessieListRow(label, subtitle = shown, subtitleLines = Int.MAX_VALUE, meta = help)
        return
    }
    val type = field.text("type")
    val grouped = type in structured || field.optBoolean("multiple")
    NessiePageMargin {
        NessieFormField(label, isRequired = recordRequired(field), help = help, error = error) {
            if (!grouped) RecordControl(session, actions, scope, field, value, change)
        }
    }
    if (grouped) RecordControl(session, actions, scope, field, value, change)
}

@Composable
private fun RecordControl(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope,
    field: JSONObject, value: Any?, change: (Any?) -> Unit,
) {
    val label = session.fieldLabel(field)
    val type = field.text("type")
    val multiple = field.optBoolean("multiple")
    when {
        multiple && type != "reference" -> {
            val items = value as? JSONArray ?: JSONArray()
            val itemField = JSONObject(field.toString()).put("multiple", false)
            for (index in 0 until items.length()) {
                key(index, items.length()) {
                    val item = items.opt(index).takeUnless { it == JSONObject.NULL }
                    RecordControl(session, actions, scope, itemField, item) {
                        change(JSONArray(items.toString()).put(index, it ?: JSONObject.NULL))
                    }
                    PageButton(session.records("fields.remove")) {
                        change(JSONArray(items.toString()).apply { remove(index) })
                    }
                }
            }
            PageButton(session.records("fields.addAnother")) {
                change(JSONArray(items.toString()).put(JSONObject.NULL))
            }
        }
        type == "reference" -> RecordReferenceField(session, actions, scope, field, value, change)
        type == "date" || type == "datetime" -> RecordDate(session, label, type == "date", value, change)
        type == "hours" -> {
            (value as? JSONObject)?.let { PageNote(session.recordHoursText(it)) }
            RecordHours(session, label, value as? JSONObject, change)
        }
        type == "json" -> RecordJson(session, label, field.obj("config").obj("schema"), value, change)
        type == "boolean" -> RecordChoice(session, label, value as? Boolean, listOf(
            true to session.records("yes"), false to session.records("no")), change)
        type == "select" -> {
            val options = field.rows("options").mapNotNull { row ->
                row.opt("value")?.let { it to row.clientsLabel() }
            }
            val current = value?.takeUnless { it == JSONObject.NULL }
            val archived = if (current == null || options.any { it.first == current }) emptyList()
                else listOf(current to session.records("fields.unavailableChoice"))
            RecordChoice(session, label, current, archived + options, change)
        }
        type in composites -> RecordComposite(session, type, value as? JSONObject ?: JSONObject(), change)
        else -> {
            val placeholder = recordPlaceholder(field.text("key")) ?: label
            RecordText(value, type, placeholder, change)
        }
    }
}

/** The typed text stays while it still means the value, so "1." is not rewritten to "1". */
@Composable
private fun RecordText(value: Any?, type: String, placeholder: String, change: (Any?) -> Unit) {
    fun parsed(text: String): Any? = when {
        text.isEmpty() -> null
        type == "number" -> text.replace(',', '.').toDoubleOrNull()?.takeIf(Double::isFinite) ?: text
        else -> text
    }
    var draft by remember { mutableStateOf(recordFieldDisplay(value)) }
    val current = value?.takeUnless { it == JSONObject.NULL }
    val means = parsed(draft)
    val same = if (current is Number) means is Number && means.toDouble() == current.toDouble() else means == current
    val text = if (same) draft else recordFieldDisplay(current)
    fun typed(input: String) {
        draft = input
        change(parsed(input))
    }
    if (type == "textarea") NessieTextArea(text, ::typed, placeholder)
    else NessieTextField(text, ::typed, placeholder, keyboardOptions = KeyboardOptions(keyboardType = when (type) {
        "email" -> KeyboardType.Email
        "phone" -> KeyboardType.Phone
        "url" -> KeyboardType.Uri
        "number", "decimal" -> KeyboardType.Decimal
        else -> KeyboardType.Text
    }))
}

/** A choice that can also be left empty. */
@Composable
private fun <T : Any> RecordChoice(
    session: PageSession, label: String, value: T?, options: List<Pair<T, String>>, change: (Any?) -> Unit,
) {
    val empty = NessieOption(-1, session.records("fields.emptyValue"))
    val selected = options.indexOfFirst { it.first == value }
    NessieSelect(label, selected, { change(options.getOrNull(it)?.first) },
        listOf(empty) + options.mapIndexed { index, option -> NessieOption(index, option.second) })
}

private fun countries() = Locale.getISOCountries().map { it to Locale("", it).displayCountry }.sortedBy { it.second }

private fun currencies() = Currency.getAvailableCurrencies()
    .map { it.currencyCode to it.currencyCode + " · " + it.displayName }.sortedBy { it.first }

@Composable
private fun RecordComposite(session: PageSession, type: String, current: JSONObject, change: (Any?) -> Unit) {
    val members = when (type) {
        "personal_name" -> listOf("first", "last") + if (current.has("full")) listOf("full") else emptyList()
        "currency" -> listOf("amount", "currency")
        else -> listOf("line1", "line2", "city", "postal", "region", "country") +
            if (current.has("lat") || current.has("lng")) listOf("lat", "lng") else emptyList()
    }
    fun put(part: String, input: Any?) {
        val updated = JSONObject(current.toString())
        if (input == null || input == "") updated.remove(part) else updated.put(part, input)
        change(updated.takeIf { it.length() > 0 })
    }
    members.forEach { part ->
        val label = session.memberLabel(part)
        NessiePageMargin {
            NessieFormField(label) {
                if (part == "country" || part == "currency") {
                    val choices = remember(part) { if (part == "country") countries() else currencies() }
                    val code = current.text(part).ifEmpty { null }
                    val unknown = if (code == null || choices.any { it.first == code }) emptyList()
                        else listOf(code to code)
                    RecordChoice(session, label, code, unknown + choices) { put(part, it) }
                } else {
                    val numeric = part == "lat" || part == "lng"
                    val kind = if (numeric) "number" else if (part == "amount") "decimal" else "text"
                    RecordText(current.opt(part), kind, label) { put(part, it) }
                }
            }
        }
    }
}
