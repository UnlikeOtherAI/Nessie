package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val UNKNOWN = "taskDialog.unknownError"
private const val DASH = "—"

/** The options offered: those not retired, then a retired one the ticket still wears. */
private fun offered(definition: JSONObject, worn: List<String>): List<JSONObject> {
    val all = definition.rows("options")
    val live = all.filter { it.text("retiredAt").isEmpty() }
    return live + all.filter { it.id in worn && it.text("retiredAt").isNotEmpty() }
}

private fun worn(kind: String, value: Any?): List<String> = when {
    kind == "select" && value is String -> listOf(value)
    value is JSONArray -> List(value.length()) { value.optString(it) }
    else -> emptyList()
}

/** What a number shows: a whole one without a fraction, as it was typed. */
private fun shown(value: Any?): String = when (value) {
    is Number -> if (value.toDouble() == Math.rint(value.toDouble())) value.toLong().toString() else value.toString()
    else -> (value as? String).orEmpty()
}

/**
 * The project's custom fields on a ticket, in the order the project keeps them. Nothing is drawn when
 * the project defines none: an empty heading names no decision.
 */
@Composable
internal fun TicketCustomFields(store: TicketStore) {
    val ordered = store.fields.sortedBy { it.optLong("position") }
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        ordered.forEach { definition -> TicketCustomField(store, definition) }
    }
    if (ordered.isNotEmpty() && store.editable && store.onOpenRoute != null) {
        NessiePageMargin {
            NessieLink(
                store.session.ticket("taskFields.manage"),
                onClick = { store.onOpenRoute?.invoke(projPath(store.projectId, "settings") + "?section=fields") },
            )
        }
    }
}

/** One control per field type, as the web draws them (`TaskFieldControl`). Typed words save when the
 * field is left; a choice saves as it is made. */
@Composable
private fun TicketCustomField(store: TicketStore, definition: JSONObject) {
    val session = store.session
    val kind = definition.text("type")
    val name = definition.text("name")
    val value = store.held.optJSONObject("fieldValues")?.opt(definition.id)?.takeUnless { it == JSONObject.NULL }
    var typed by remember(definition.id) { mutableStateOf(shown(store.typedFields[definition.id] ?: value)) }
    /** The field was left while another change was being sent; its words go as soon as that ends. */
    var waiting by remember { mutableStateOf(false) }
    var focused by remember { mutableStateOf(false) }
    var invalid by remember { mutableStateOf(false) }
    var choosing by remember { mutableStateOf(false) }
    var chosen by remember { mutableStateOf(emptySet<String>()) }
    val editable = store.editable && !store.writing
    val save: (Any?) -> Unit = { next -> store.change(session.ticket(UNKNOWN)) { store.setField(definition.id, next) } }
    // What the server holds replaces the words only while nobody is typing them.
    LaunchedEffect(value) { if (!focused && definition.id !in store.typedFields) typed = shown(value) }

    /** What the words stand for: JSON's null clears the field; null for a number that is not one. */
    fun parsed(words: String): Any? = when {
        words.isEmpty() -> JSONObject.NULL
        kind != "number" -> words
        else -> words.trim().replace(',', '.').toDoubleOrNull()?.takeIf(Double::isFinite)
            // A whole number comes back from the server as one.
            ?.let { if (it == Math.rint(it) && Math.abs(it) < Int.MAX_VALUE) it.toInt() else it }
    }

    /** The typed words go now. A number that is not one is kept and not sent. */
    fun commit() {
        waiting = !editable
        if (!editable) return
        if (parsed(typed) == null) {
            invalid = true
            return
        }
        // A new ticket's draft has them already, and what was sent once is not sent again.
        store.typedFields[definition.id]?.let(save)
    }
    LaunchedEffect(editable) { if (editable && waiting) commit() }

    when (kind) {
        "date" -> TicketDayRow(store, name, (value as? String).orEmpty(), editable, save)
        "multi_select" -> {
            val options = offered(definition, worn(kind, value))
            val inside = worn(kind, value)
            NessieSection {
                NessieListRow(
                    name, accessory = NessieRowAccessory.Chevron,
                    onClick = if (editable) ({ chosen = inside.toSet(); choosing = true }) else null,
                )
                if (inside.isNotEmpty()) {
                    Row(Modifier.padding(NessieSpace.s16),
                        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                        inside.forEach { id ->
                            options.firstOrNull { it.id == id }?.let { option ->
                                val remove = if (editable) ({ save(JSONArray(inside - id)) }) else null
                                NessieChip(option.text("label"), onRemove = remove)
                            }
                        }
                    }
                }
            }
            if (choosing) {
                NessieSheet(
                    name, true, { choosing = false }, size = NessieSheetSize.Medium,
                    confirm = NessieSheetAction(session.ticket("taskDescription.done"), enabled = !store.writing) {
                        choosing = false
                        save(JSONArray(chosen.toList()))
                    },
                ) {
                    TicketOptionResults(
                        session, store.actions, options, chosen,
                        { id -> chosen = if (id in chosen) chosen - id else chosen + id },
                        session.ticket("taskFields.noOptions"), mark = { TicketOptionMark(it) },
                    )
                }
            }
        }
        "select", "user" -> {
            val unassigned = session.ticket("taskFields.unassigned")
            val options = if (kind == "user") {
                val people = store.people.map { NessieOption(it.id, it.directoryName.ifEmpty { it.id }) }
                listOf(NessieOption("", unassigned)) + people
            } else {
                val live = offered(definition, worn(kind, value)).map { NessieOption(it.id, it.text("label")) }
                listOf(NessieOption("", DASH)) + live
            }
            NessiePageMargin {
                NessieFormField(name) {
                    if (kind == "select" && options.size == 1) NessieListRow(session.ticket("taskFields.noOptions"))
                    else NessieSelect(
                        if (kind == "user") unassigned else session.ticket("taskFields.noOptions"),
                        (value as? String)?.takeIf(String::isNotEmpty),
                        { save(it.takeIf(String::isNotEmpty)) }, options, enabled = editable,
                    )
                }
            }
        }
        else -> NessiePageMargin {
            val link = kind == "url"
            val keyboard = when {
                kind == "number" -> KeyboardType.Decimal
                link -> KeyboardType.Uri
                else -> KeyboardType.Text
            }
            NessieFormField(name, error = session.proj("common.forms.actionFailed").takeIf { invalid }) {
                NessieTextField(
                    typed,
                    {
                        typed = it
                        invalid = false
                        store.typeField(definition.id, parsed(it))
                    },
                    if (link) "https://" else name,
                    hasError = invalid, enabled = editable,
                    keyboardOptions = KeyboardOptions(
                        keyboardType = keyboard,
                        autoCorrectEnabled = false, capitalization = KeyboardCapitalization.None,
                    ),
                    onSubmit = { commit() },
                    modifier = Modifier.onFocusChanged { state ->
                        focused = state.hasFocus
                        if (!state.hasFocus) commit()
                    },
                )
            }
        }
    }
}
