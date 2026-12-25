package works.nessie.chat

import java.text.Normalizer
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

// What the column editor holds while a person fills it in, and the request it becomes: a new
// column, or the changes to one that exists (`column-draft.ts` on the web).

/** A choice as edited: an existing one keeps its code, a new one gets one when the column is saved. */
internal data class TableChoiceDraft(val key: Int, val code: String?, val label: String)

/** What is wrong with a draft before it is sent. */
internal enum class TableColumnDraftProblem { NAME, CHOICES, SCALE }

private const val UNIT_LENGTH = 40
private const val MOST_PLACES = 10

internal data class TableColumnDraft(
    val name: String = "",
    val type: TableColumnType = TableColumnType.TEXT,
    val unit: String = "",
    /** Decimal places, as typed; blank leaves the number as it comes. */
    val scale: String = "",
    val choices: List<TableChoiceDraft> = emptyList(),
    val description: String = "",
    val isRequired: Boolean = false,
    val isUnique: Boolean = false,
) {
    /** The choices with a code each, in the order shown; blank rows are left out. */
    val choiceList: List<TableChoiceOption>
        get() {
            val taken = choices.mapNotNull { it.code }.toMutableSet()
            return choices.mapNotNull { choice ->
                val label = choice.label.trim()
                if (label.isEmpty()) return@mapNotNull null
                val code = choice.code ?: tableChoiceCode(label, taken).also { taken.add(it) }
                TableChoiceOption(code, label)
            }
        }

    val problems: List<TableColumnDraftProblem>
        get() {
            val found = mutableListOf<TableColumnDraftProblem>()
            if (name.trim().isEmpty()) found.add(TableColumnDraftProblem.NAME)
            if (type == TableColumnType.CHOICE && choiceList.isEmpty()) found.add(TableColumnDraftProblem.CHOICES)
            val places = scale.trim()
            if (type == TableColumnType.DECIMAL && places.isNotEmpty() &&
                (places.toIntOrNull() ?: -1) !in 0..MOST_PLACES
            ) {
                found.add(TableColumnDraftProblem.SCALE)
            }
            return found
        }

    /** The options the column's type takes. */
    fun options(): JSONObject {
        val wire = JSONObject()
        val trimmedUnit = unit.trim().take(UNIT_LENGTH)
        when (type) {
            TableColumnType.DECIMAL -> {
                if (trimmedUnit.isNotEmpty()) wire.put("unit", trimmedUnit)
                scale.trim().toIntOrNull()?.let { wire.put("scale", it) }
            }
            TableColumnType.INTEGER -> if (trimmedUnit.isNotEmpty()) wire.put("unit", trimmedUnit)
            TableColumnType.CHOICE -> wire.put(
                "choices",
                JSONArray(choiceList.map { JSONObject().put("code", it.code).put("label", it.label) }),
            )
            TableColumnType.BOOLEAN, TableColumnType.DATE, TableColumnType.INSTANT -> Unit
            TableColumnType.TEXT -> wire.put("format", "plain")
            TableColumnType.MULTILINE, TableColumnType.EMAIL, TableColumnType.URL, TableColumnType.PHONE ->
                wire.put("format", type.wire)
        }
        return wire
    }

    /** A new column. */
    fun definition(): JSONObject {
        val wire = JSONObject().put("name", name.trim()).put("kind", type.kind.wire).put("options", options())
            .put("required", isRequired).put("unique", isUnique)
        if (description.trim().isNotEmpty()) wire.put("description", description.trim())
        return wire
    }

    /** The changes to a column that exists, and nothing left alone. `emptyUnconvertible` is sent only
     * after the person has seen how many values a type change empties. */
    fun update(column: TableColumn, emptyUnconvertible: Boolean): JSONObject {
        val before = of(column)
        val wire = JSONObject()
        if (name.trim() != column.name) wire.put("name", name.trim())
        if (description.trim() != column.description) wire.put("description", description.trim())
        if (isRequired != column.isRequired) wire.put("required", isRequired)
        if (isUnique != column.isUnique) wire.put("unique", isUnique)
        if (type != before.type && type.kind != column.kind) wire.put("kind", type.kind.wire)
        if (type != before.type || !sameOptions(before)) wire.put("options", options())
        if (emptyUnconvertible) wire.put("emptyUnconvertible", true)
        return wire
    }

    private fun sameOptions(other: TableColumnDraft): Boolean =
        unit.trim() == other.unit.trim() && scale.trim() == other.scale.trim() && choiceList == other.choiceList

    companion object {
        fun of(column: TableColumn) = TableColumnDraft(
            name = column.name,
            type = column.style.type,
            unit = column.style.unit.orEmpty(),
            scale = column.style.scale?.toString().orEmpty(),
            choices = column.style.choices.mapIndexed { index, held ->
                TableChoiceDraft(index, held.code, held.label)
            },
            description = column.description,
            isRequired = column.isRequired,
            isUnique = column.isUnique,
        )
    }
}

private const val CODE_LENGTH = 56

/** A choice's code, made from its label once: lower case with every other character a `_`, unique
 * in the column. */
internal fun tableChoiceCode(label: String, taken: Set<String>): String {
    val folded = Normalizer.normalize(label, Normalizer.Form.NFKD).lowercase(Locale.ROOT)
    val built = StringBuilder()
    var gap = false
    for (mark in folded) {
        if (mark.code in 0x300..0x36F) continue
        if (mark in 'a'..'z' || mark in '0'..'9') {
            if (gap && built.isNotEmpty()) built.append('_')
            gap = false
            built.append(mark)
        } else {
            gap = true
        }
    }
    val base = built.toString().take(CODE_LENGTH).ifEmpty { "choice" }
    var code = base
    var next = 2
    while (code in taken) {
        code = base + "_" + next
        next += 1
    }
    return code
}
