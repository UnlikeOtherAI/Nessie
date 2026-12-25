package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

// What `/api/v1/tables` answers, read by type. Every shape follows
// `packages/schemas/src/team-data`: a field the schema does not describe is
// ignored, and one that is missing or of another type fails the whole read.
// Nothing on a tables screen reads a field by guessing its name.

/** An answer this build cannot read: a field missing, or of another type than the schema says. */
internal class TableShapeError(val field: String) : IOException("tables: $field")

/** The value a field holds; a missing field, an empty one, or one of another type fails the read. */
internal fun JSONObject.required(name: String): Any {
    if (!has(name) || isNull(name)) throw TableShapeError(name)
    return get(name)
}

internal fun JSONObject.requiredString(name: String): String =
    required(name) as? String ?: throw TableShapeError(name)

/** A field the schema marks optional: absent is nothing here; present, it must be text. */
internal fun JSONObject.optionalString(name: String): String? =
    if (!has(name) || isNull(name)) null else get(name) as? String ?: throw TableShapeError(name)

/** A whole number, exactly: a fraction or a figure beyond what a JSON number holds exactly fails. */
internal fun JSONObject.requiredLong(name: String): Long {
    val figure = (required(name) as? Number)?.toDouble() ?: throw TableShapeError(name)
    if (figure != Math.rint(figure) || Math.abs(figure) >= 9.007199254740992E15) throw TableShapeError(name)
    return figure.toLong()
}

internal fun JSONObject.requiredInt(name: String): Int {
    val value = requiredLong(name)
    if (value > Int.MAX_VALUE || value < Int.MIN_VALUE) throw TableShapeError(name)
    return value.toInt()
}

internal fun JSONObject.requiredDouble(name: String): Double =
    (required(name) as? Number)?.toDouble() ?: throw TableShapeError(name)

internal fun JSONObject.requiredBoolean(name: String): Boolean =
    required(name) as? Boolean ?: throw TableShapeError(name)

internal fun JSONObject.requiredObject(name: String): JSONObject =
    required(name) as? JSONObject ?: throw TableShapeError(name)

internal fun JSONObject.requiredArray(name: String): JSONArray =
    required(name) as? JSONArray ?: throw TableShapeError(name)

/** A field the schema marks optional: absent is nothing here; present, it must be an object. */
internal fun JSONObject.optionalObject(name: String): JSONObject? =
    if (!has(name) || isNull(name)) null else get(name) as? JSONObject ?: throw TableShapeError(name)

/** A field the schema marks optional: absent is nothing here; present, it must be a list. */
internal fun JSONObject.optionalArray(name: String): JSONArray? =
    if (!has(name) || isNull(name)) null else get(name) as? JSONArray ?: throw TableShapeError(name)

internal fun JSONArray.requiredObjects(): List<JSONObject> =
    (0 until length()).map { get(it) as? JSONObject ?: throw TableShapeError("[$it]") }

internal fun JSONArray.requiredStrings(): List<String> =
    (0 until length()).map { get(it) as? String ?: throw TableShapeError("[$it]") }

internal fun JSONArray.cells(): List<TableCell> = (0 until length()).map { TableCell.of(get(it)) }

/** A cell on the wire. Empty is an empty cell in every kind (`TableCellValueSchema`). */
internal sealed class TableCell {
    object Empty : TableCell()
    data class Text(val value: String) : TableCell()
    data class Figure(val value: Double) : TableCell()
    data class Flag(val value: Boolean) : TableCell()

    val text: String? get() = (this as? Text)?.value
    val figure: Double? get() = (this as? Figure)?.value
    val isOn: Boolean? get() = (this as? Flag)?.value

    /** The value as the wire carries it. */
    fun wire(): Any = when (this) {
        is Empty -> JSONObject.NULL
        is Text -> value
        is Figure -> value
        is Flag -> value
    }

    companion object {
        fun of(any: Any?): TableCell = when (any) {
            null, JSONObject.NULL -> Empty
            is String -> Text(any)
            is Number -> Figure(any.toDouble())
            is Boolean -> Flag(any)
            else -> throw TableShapeError("cell")
        }
    }
}

/** A cell read by its key: absent is an empty cell. */
internal fun JSONObject.cell(name: String): TableCell = TableCell.of(if (has(name)) get(name) else null)

/** Who did something: `user:<id>`, `agent:<id>` or `system`, with the name resolved when read. */
internal data class TableActor(val actor: String, val kind: String, val id: String?, val name: String?) {
    companion object {
        fun of(wire: JSONObject) = TableActor(
            actor = wire.requiredString("actor"),
            kind = wire.requiredString("kind"),
            id = wire.optionalString("id"),
            name = wire.optionalString("name"),
        )
    }
}

/** A refusal as the API's one error envelope carries it (`TableRefusalSchema`). The interface never
 * shows `message`; each code has its own sentence. */
internal data class TableRefusal(
    val code: String,
    val path: String,
    val count: Int?,
    val alternatives: List<String>?,
    val examples: List<TableCell>?,
    /** The rows a column change would touch: up to 100. */
    val rowIds: List<String>?,
) {
    companion object {
        fun of(wire: JSONObject) = TableRefusal(
            code = wire.requiredString("code"),
            path = wire.requiredString("path"),
            count = if (wire.has("count")) wire.requiredInt("count") else null,
            alternatives = if (wire.has("alternatives")) wire.requiredArray("alternatives").requiredStrings() else null,
            examples = if (wire.has("examples")) wire.requiredArray("examples").cells() else null,
            rowIds = if (wire.has("rowIds")) wire.requiredArray("rowIds").requiredStrings() else null,
        )
    }
}
