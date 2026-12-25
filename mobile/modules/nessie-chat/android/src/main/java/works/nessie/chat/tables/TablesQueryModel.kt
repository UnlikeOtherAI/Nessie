package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

// The query document: one closed shape a person builds by tapping, a model
// drafts and an agent writes (`packages/schemas/src/team-data/query.ts`).
// Nothing here is SQL. It decodes what a saved view or a drafted question holds,
// and builds what the list runs.

/** A sort: a field in a records query, a dimension or metric id in an aggregate. */
internal data class TableOrder(val field: String, val direction: String) {
    fun wire(): JSONObject = JSONObject().put("by", field).put("dir", direction)

    companion object {
        fun of(wire: JSONObject) = TableOrder(
            field = wire.requiredString("by"), direction = wire.requiredString("dir"),
        )
    }
}

/** The operators a predicate leaf names; `op` is unique across the leaf shapes. */
internal enum class TableComparison(val wire: String) {
    EQUALS("eq"), IS_NOT("ne"), MORE_THAN("gt"), AT_LEAST("gte"), LESS_THAN("lt"), AT_MOST("lte"),
    ANY_OF("in"), NONE_OF("notIn"), IS_NULL("isNull"), IS_NOT_NULL("isNotNull"), CONTAINS("contains"),
    STARTS_WITH("startsWith"), IN_LAST("inLast"), IN_CURRENT("inCurrent"), IN_PREVIOUS("inPrevious"),
    IN_TABLE("inTable"), NOT_IN_TABLE("notInTable");

    companion object {
        fun of(wire: String) = entries.firstOrNull { it.wire == wire } ?: throw TableShapeError("op")
    }
}

/** One condition on one field: a column's key or a reserved key such as `id`. Each operator takes
 * its own parts, and reading refuses a leaf without them. */
internal data class TableFieldPredicate(
    val field: String,
    val comparison: TableComparison,
    /** What the six comparisons, `contains` and `startsWith` compare with. */
    val value: TableCell? = null,
    /** What `in` and `notIn` match. */
    val values: List<TableCell>? = null,
    /** How many `unit`s back `inLast` reads. */
    val amount: Int? = null,
    /** `day`, `week` or `month`. */
    val unit: String? = null,
    /** Another table in the same team, and a column of it with the field's kind, for a lookup. */
    val table: String? = null,
    val column: String? = null,
    /** Text comparisons ignore capitals unless this is false. */
    val caseInsensitive: Boolean? = null,
) {
    /** The leaf as the wire carries it. */
    fun wire(): JSONObject {
        val wire = JSONObject().put("kind", "predicate").put("field", field).put("op", comparison.wire)
        value?.let { wire.put("value", it.wire()) }
        values?.let { wire.put("values", JSONArray(it.map(TableCell::wire))) }
        amount?.let { wire.put("amount", it) }
        unit?.let { wire.put("unit", it) }
        table?.let { wire.put("table", it) }
        column?.let { wire.put("column", it) }
        caseInsensitive?.let { wire.put("caseInsensitive", it) }
        return wire
    }

    companion object {
        fun of(wire: JSONObject): TableFieldPredicate {
            val comparison = TableComparison.of(wire.requiredString("op"))
            val base = TableFieldPredicate(field = wire.requiredString("field"), comparison = comparison)
            fun capitals(): Boolean? =
                if (wire.has("caseInsensitive")) wire.requiredBoolean("caseInsensitive") else null
            return when (comparison) {
                TableComparison.EQUALS, TableComparison.IS_NOT, TableComparison.MORE_THAN,
                TableComparison.AT_LEAST, TableComparison.LESS_THAN, TableComparison.AT_MOST,
                TableComparison.CONTAINS, TableComparison.STARTS_WITH ->
                    base.copy(value = TableCell.of(wire.required("value")), caseInsensitive = capitals())
                TableComparison.ANY_OF, TableComparison.NONE_OF -> base.copy(
                    values = wire.requiredArray("values").cells(), caseInsensitive = capitals(),
                )
                TableComparison.IS_NULL, TableComparison.IS_NOT_NULL -> base
                TableComparison.IN_LAST ->
                    base.copy(amount = wire.requiredInt("amount"), unit = wire.requiredString("unit"))
                TableComparison.IN_CURRENT, TableComparison.IN_PREVIOUS -> base.copy(unit = wire.requiredString("unit"))
                TableComparison.IN_TABLE, TableComparison.NOT_IN_TABLE -> base.copy(
                    table = wire.requiredString("table"), column = wire.requiredString("column"),
                    caseInsensitive = capitals(),
                )
            }
        }
    }
}

/** A tree of conditions over fields (`TablePredicate`). */
internal sealed class TablePredicate {
    data class Field(val leaf: TableFieldPredicate) : TablePredicate()

    /** Rows that match every item. */
    data class All(val items: List<TablePredicate>) : TablePredicate()

    /** Rows that match any item. */
    data class AnyOf(val items: List<TablePredicate>) : TablePredicate()
    data class Not(val item: TablePredicate) : TablePredicate()

    /** One for each condition, however they are grouped (`countConditions` on the web). */
    val conditionCount: Int
        get() = when (this) {
            is Field -> 1
            is All -> items.sumOf { it.conditionCount }
            is AnyOf -> items.sumOf { it.conditionCount }
            is Not -> item.conditionCount
        }

    fun wire(): JSONObject = when (this) {
        is Field -> leaf.wire()
        is All -> JSONObject().put("kind", "and").put("items", JSONArray(items.map(TablePredicate::wire)))
        is AnyOf -> JSONObject().put("kind", "or").put("items", JSONArray(items.map(TablePredicate::wire)))
        is Not -> JSONObject().put("kind", "not").put("item", item.wire())
    }

    companion object {
        fun of(wire: JSONObject): TablePredicate = when (wire.requiredString("kind")) {
            "predicate" -> Field(TableFieldPredicate.of(wire))
            "and" -> All(wire.requiredArray("items").requiredObjects().map(TablePredicate::of))
            "or" -> AnyOf(wire.requiredArray("items").requiredObjects().map(TablePredicate::of))
            "not" -> Not(TablePredicate.of(wire.requiredObject("item")))
            else -> throw TableShapeError("kind")
        }
    }
}

/** One leaf of `having`: a comparison, a set or a blank test on a metric's output id. */
internal data class TableMetricLeaf(
    val metric: String,
    val comparison: TableComparison,
    val value: TableCell? = null,
    val values: List<TableCell>? = null,
) {
    fun wire(): JSONObject {
        val wire = JSONObject().put("kind", "predicate").put("metric", metric).put("op", comparison.wire)
        value?.let { wire.put("value", it.wire()) }
        values?.let { wire.put("values", JSONArray(it.map(TableCell::wire))) }
        return wire
    }

    companion object {
        fun of(wire: JSONObject): TableMetricLeaf {
            val comparison = TableComparison.of(wire.requiredString("op"))
            val base = TableMetricLeaf(metric = wire.requiredString("metric"), comparison = comparison)
            return when (comparison) {
                TableComparison.EQUALS, TableComparison.IS_NOT, TableComparison.MORE_THAN,
                TableComparison.AT_LEAST, TableComparison.LESS_THAN, TableComparison.AT_MOST ->
                    base.copy(value = TableCell.of(wire.required("value")))
                TableComparison.ANY_OF, TableComparison.NONE_OF ->
                    base.copy(values = wire.requiredArray("values").cells())
                TableComparison.IS_NULL, TableComparison.IS_NOT_NULL -> base
                // A metric is compared, matched among values, or tested for blank; never looked up or dated.
                else -> throw TableShapeError("op")
            }
        }
    }
}

/** A predicate tree over an aggregate's metrics (`TableHaving`). */
internal sealed class TableHaving {
    data class Leaf(val leaf: TableMetricLeaf) : TableHaving()
    data class All(val items: List<TableHaving>) : TableHaving()
    data class AnyOf(val items: List<TableHaving>) : TableHaving()
    data class Not(val item: TableHaving) : TableHaving()

    fun wire(): JSONObject = when (this) {
        is Leaf -> leaf.wire()
        is All -> JSONObject().put("kind", "and").put("items", JSONArray(items.map(TableHaving::wire)))
        is AnyOf -> JSONObject().put("kind", "or").put("items", JSONArray(items.map(TableHaving::wire)))
        is Not -> JSONObject().put("kind", "not").put("item", item.wire())
    }

    companion object {
        fun of(wire: JSONObject): TableHaving = when (wire.requiredString("kind")) {
            "predicate" -> Leaf(TableMetricLeaf.of(wire))
            "and" -> All(wire.requiredArray("items").requiredObjects().map(TableHaving::of))
            "or" -> AnyOf(wire.requiredArray("items").requiredObjects().map(TableHaving::of))
            "not" -> Not(TableHaving.of(wire.requiredObject("item")))
            else -> throw TableShapeError("kind")
        }
    }
}

/** How rows are grouped: by a field, or by a date field in buckets (`TableDimensionSchema`). */
internal data class TableDimension(
    val field: String,
    /** `day`, `week`, `month` or `year`; null for a plain field. */
    val grain: String?,
    /** The output id an aggregate names this dimension by. */
    val id: String,
) {
    val isBucket: Boolean get() = grain != null

    fun wire(): JSONObject = if (grain == null) {
        JSONObject().put("kind", "field").put("field", field)
    } else JSONObject().put("kind", "timeBucket").put("field", field).put("grain", grain).put("id", id)

    companion object {
        fun of(wire: JSONObject): TableDimension {
            val field = wire.requiredString("field")
            return when (wire.requiredString("kind")) {
                "field" -> TableDimension(field = field, grain = null, id = field)
                "timeBucket" -> TableDimension(
                    field = field, grain = wire.requiredString("grain"), id = wire.requiredString("id"),
                )
                else -> throw TableShapeError("kind")
            }
        }

        /** A group by a field; a date may be grouped by a grain, and is then named by the key and it. */
        fun group(field: String, grain: String?): TableDimension {
            if (grain == null) return TableDimension(field = field, grain = null, id = field)
            val key = field.take(63 - grain.length - 1) + "_" + grain
            return TableDimension(field = field, grain = grain, id = key)
        }
    }
}

/** What an aggregate works out for each group (`TableMetricSchema`). */
internal data class TableMetric(
    val id: String,
    /** `count`, `countDistinct`, `sum`, `avg`, `min` or `max`. */
    val operation: String,
    val field: String?,
    /** A condition on the rows the metric counts: `filled` is a count where the column is not blank. */
    val filter: TablePredicate?,
) {
    fun wire(): JSONObject {
        val wire = JSONObject().put("id", id).put("op", operation)
        field?.let { wire.put("field", it) }
        filter?.let { wire.put("where", it.wire()) }
        return wire
    }

    companion object {
        fun of(wire: JSONObject) = TableMetric(
            id = wire.requiredString("id"),
            operation = wire.requiredString("op"),
            field = wire.optionalString("field"),
            filter = wire.optionalObject("where")?.let(TablePredicate::of),
        )
    }
}
