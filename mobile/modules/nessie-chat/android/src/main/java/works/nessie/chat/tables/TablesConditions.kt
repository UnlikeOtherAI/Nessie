package works.nessie.chat

import java.util.Locale
import java.util.UUID

// The Filter sheet's conditions and the predicate they are (`conditions.ts` on
// the web). A condition is one row a person sees: a column, an operator in
// words, a value. "between" is two predicates shown as one; a group is one
// level of "any of these" inside "all of these", or the other way round.

/** A field a query can name: a live column by key, or one of the five every row has. */
internal data class TableQueryField(
    val key: String,
    /** The column's name, or the reserved field's translated name. */
    val name: String,
    val style: TableColumnStyle,
    val reserved: Boolean,
)

/** The keys every row has, never usable as a column key (`TABLE_RESERVED_KEYS`). */
internal val TABLE_RESERVED_KEYS = listOf("id", "created_at", "updated_at", "created_by", "updated_by")

/** One operator in words, as the Filter sheet lists them (`CONDITION_OPS`); `wire` is its key under `filter.op`. */
internal enum class TableConditionOp(val wire: String) {
    EQUALS("is"), IS_NOT("isNot"), CONTAINS("contains"), STARTS_WITH("startsWith"), MORE_THAN("moreThan"),
    AT_LEAST("atLeast"), LESS_THAN("lessThan"), AT_MOST("atMost"), BETWEEN("between"), IN_LAST("inLast"),
    THIS_WEEK("thisWeek"), THIS_MONTH("thisMonth"), LAST_MONTH("lastMonth"), IS_YES("isYes"), IS_NO("isNo"),
    IS_ANY_OF("isAnyOf"), IS_BLANK("isBlank"), IS_FILLED_IN("isFilledIn"), IN_TABLE("inTable"),
    NOT_IN_TABLE("notInTable");

    /** The operators that take a value typed in the column's editor. */
    val takesValue: Boolean
        get() = this == EQUALS || this == IS_NOT || this == CONTAINS || this == STARTS_WITH || this == MORE_THAN
            || this == AT_LEAST || this == LESS_THAN || this == AT_MOST || this == BETWEEN
}

/** The operators a column's type offers, in the order the sheet lists them (`opsFor`). */
internal fun tableConditionOps(type: TableColumnType): List<TableConditionOp> {
    val comparisons = listOf(
        TableConditionOp.EQUALS, TableConditionOp.IS_NOT, TableConditionOp.MORE_THAN, TableConditionOp.AT_LEAST,
        TableConditionOp.LESS_THAN, TableConditionOp.AT_MOST, TableConditionOp.BETWEEN,
    )
    val lookups = listOf(TableConditionOp.IN_TABLE, TableConditionOp.NOT_IN_TABLE)
    val blank = listOf(TableConditionOp.IS_BLANK, TableConditionOp.IS_FILLED_IN)
    return when (type) {
        TableColumnType.TEXT, TableColumnType.MULTILINE, TableColumnType.EMAIL, TableColumnType.URL,
        TableColumnType.PHONE -> listOf(
            TableConditionOp.EQUALS, TableConditionOp.IS_NOT, TableConditionOp.CONTAINS, TableConditionOp.STARTS_WITH,
        ) + blank + lookups
        TableColumnType.BOOLEAN ->
            listOf(TableConditionOp.IS_YES, TableConditionOp.IS_NO, TableConditionOp.IS_BLANK) + lookups
        TableColumnType.CHOICE -> listOf(
            TableConditionOp.EQUALS, TableConditionOp.IS_ANY_OF, TableConditionOp.IS_NOT, TableConditionOp.IS_BLANK,
        ) + lookups
        TableColumnType.DATE, TableColumnType.INSTANT -> comparisons + listOf(
            TableConditionOp.IN_LAST, TableConditionOp.THIS_WEEK, TableConditionOp.THIS_MONTH,
            TableConditionOp.LAST_MONTH,
        ) + blank + lookups
        else -> comparisons + blank + lookups
    }
}

/** "is in another table's column": that table's key and the column of it with the field's kind. */
internal data class TableLookup(val table: String, val column: String)

/** One condition on one field (`Condition`). */
internal data class TableCondition(
    val id: String = UUID.randomUUID().toString(),
    val field: String,
    val operation: TableConditionOp = TableConditionOp.IS_BLANK,
    /** The value as a person types it, in the column's own editor text. */
    val value: String = "",
    /** The second value of "between". */
    val upper: String = "",
    /** The choices "is any of" holds, by code. */
    val values: List<String> = emptyList(),
    /** "in the last … days". */
    val amount: String = "",
    val lookup: TableLookup? = null,
    /** Text conditions ignore capitals unless this is on. */
    val matchCapitals: Boolean = false,
) {
    /** A new condition on a field, with the first operator its type offers (`newCondition`). */
    constructor(field: TableQueryField) : this(
        field = field.key,
        operation = tableConditionOps(field.style.type).firstOrNull() ?: TableConditionOp.IS_BLANK,
    )

    /** Whether the condition shows anything to compare with (`hasValueEditor`). */
    val hasValueEditor: Boolean
        get() = operation.takesValue || operation == TableConditionOp.IN_LAST || operation == TableConditionOp.IN_TABLE
            || operation == TableConditionOp.NOT_IN_TABLE

    /** The operator changed; what was typed stays when it still fits. */
    fun changing(operation: TableConditionOp) = copy(operation = operation)
}

/** Whether rows match every condition or any of them. */
internal enum class TableMatch {
    ALL, ANY;

    /** The word that joins the conditions (`filter.all`, `filter.any`). */
    val word: String get() = name.lowercase(Locale.ROOT)
}

/** A group of conditions, one level deep. */
internal data class TableConditionGroup(
    val id: String = UUID.randomUUID().toString(),
    val match: TableMatch,
    val conditions: List<TableCondition>,
)

internal sealed class TableFilterItem {
    data class Condition(val condition: TableCondition) : TableFilterItem()
    data class Group(val group: TableConditionGroup) : TableFilterItem()

    val id: String
        get() = when (this) {
            is Condition -> condition.id
            is Group -> group.id
        }
}

/** What the Filter sheet holds (`FilterDraft`). */
internal data class TableFilterDraft(
    val match: TableMatch = TableMatch.ALL,
    val items: List<TableFilterItem> = emptyList(),
) {
    /** One for each condition, however they are grouped. */
    val conditionCount: Int
        get() = items.sumOf {
            when (it) {
                is TableFilterItem.Condition -> 1
                is TableFilterItem.Group -> it.group.conditions.size
            }
        }
}

/** A typed value as the scalar the field compares with; null while it is empty or does not fit. */
internal fun tableScalarOf(field: TableQueryField, text: String, locale: Locale): TableCell? {
    val trimmed = text.trim()
    if (field.style.type == TableColumnType.TEXT || field.style.type == TableColumnType.MULTILINE) {
        return if (trimmed.isEmpty()) null else TableCell.Text(text)
    }
    if (trimmed.isEmpty()) return null
    return when (field.style.type) {
        TableColumnType.DECIMAL ->
            tableNormaliseFigure(tableStripUnit(trimmed, field.style.unit), locale)?.let(TableCell::Text)
        TableColumnType.INTEGER -> tableNormaliseFigure(tableStripUnit(trimmed, field.style.unit), locale)
            ?.takeIf { '.' !in it }?.toIntOrNull()?.let { TableCell.Figure(it.toDouble()) }
        TableColumnType.DATE -> TableCell.Text(trimmed).takeIf { tableCalendarDay(trimmed) != null }
        TableColumnType.INSTANT -> TableCell.Text(trimmed).takeIf { parseTime(trimmed) != null }
        TableColumnType.CHOICE -> TableCell.Text(trimmed).takeIf { field.style.choices.any { it.code == trimmed } }
        else -> TableCell.Text(trimmed)
    }
}

/** The six comparisons with one typed value, each the operator it is. */
private val tableComparisons = mapOf(
    TableConditionOp.EQUALS to TableComparison.EQUALS,
    TableConditionOp.IS_NOT to TableComparison.IS_NOT,
    TableConditionOp.MORE_THAN to TableComparison.MORE_THAN,
    TableConditionOp.AT_LEAST to TableComparison.AT_LEAST,
    TableConditionOp.LESS_THAN to TableComparison.LESS_THAN,
    TableConditionOp.AT_MOST to TableComparison.AT_MOST,
)

/** The comparisons with one typed value, each the operator it is; `tableComparisons` the other way round. */
private val tableComparisonWords = tableComparisons.entries.associate { (word, comparison) -> comparison to word }

/** Whether a text comparison ignores capitals: unless the condition asks to match them. */
private fun tableIgnoresCapitals(field: TableQueryField, condition: TableCondition): Boolean? =
    if (field.style.kind == TableColumnKind.TEXT && !condition.matchCapitals) true else null

/** The predicates that compare the field with the value typed for it. */
private fun tableComparePredicates(
    field: TableQueryField, condition: TableCondition, locale: Locale, capitals: Boolean?,
): List<TablePredicate>? {
    val scalar = tableScalarOf(field, condition.value, locale) ?: return null
    val comparison = tableComparisons[condition.operation] ?: return null
    val leaf =
        TableFieldPredicate(field = field.key, comparison = comparison, value = scalar, caseInsensitive = capitals)
    return listOf(TablePredicate.Field(leaf))
}

/** "between" is two predicates: at least the first value, at most the second. */
private fun tableBetweenPredicates(
    field: TableQueryField, condition: TableCondition, locale: Locale,
): List<TablePredicate>? {
    val from = tableScalarOf(field, condition.value, locale) ?: return null
    val until = tableScalarOf(field, condition.upper, locale) ?: return null
    val lower = TableFieldPredicate(field = field.key, comparison = TableComparison.AT_LEAST, value = from)
    val upper = TableFieldPredicate(field = field.key, comparison = TableComparison.AT_MOST, value = until)
    return listOf(TablePredicate.Field(lower), TablePredicate.Field(upper))
}

/** The predicates of an operator that compares with nothing typed: blank, yes, this week. */
private fun tablePlainPredicates(key: String, operation: TableConditionOp): List<TablePredicate>? {
    val leaf = when (operation) {
        TableConditionOp.IS_BLANK -> TableFieldPredicate(field = key, comparison = TableComparison.IS_NULL)
        TableConditionOp.IS_FILLED_IN -> TableFieldPredicate(field = key, comparison = TableComparison.IS_NOT_NULL)
        TableConditionOp.IS_YES ->
            TableFieldPredicate(field = key, comparison = TableComparison.EQUALS, value = TableCell.Flag(true))
        TableConditionOp.IS_NO ->
            TableFieldPredicate(field = key, comparison = TableComparison.EQUALS, value = TableCell.Flag(false))
        TableConditionOp.THIS_WEEK ->
            TableFieldPredicate(field = key, comparison = TableComparison.IN_CURRENT, unit = "week")
        TableConditionOp.THIS_MONTH ->
            TableFieldPredicate(field = key, comparison = TableComparison.IN_CURRENT, unit = "month")
        TableConditionOp.LAST_MONTH ->
            TableFieldPredicate(field = key, comparison = TableComparison.IN_PREVIOUS, unit = "month")
        else -> return null
    }
    return listOf(TablePredicate.Field(leaf))
}

/** The predicates one condition is: one, or two for "between". Null while it is not finished, so
 * the list shows what the finished conditions match and nothing half-made (`conditionPredicates`). */
internal fun tableConditionPredicates(
    condition: TableCondition, field: TableQueryField, locale: Locale,
): List<TablePredicate>? {
    val key = field.key
    val capitals = tableIgnoresCapitals(field, condition)
    fun leaf(comparison: TableComparison): TableFieldPredicate =
        TableFieldPredicate(field = key, comparison = comparison, caseInsensitive = capitals)
    return when (condition.operation) {
        TableConditionOp.EQUALS, TableConditionOp.IS_NOT, TableConditionOp.MORE_THAN, TableConditionOp.AT_LEAST,
        TableConditionOp.LESS_THAN, TableConditionOp.AT_MOST ->
            tableComparePredicates(field, condition, locale, capitals)
        TableConditionOp.BETWEEN -> tableBetweenPredicates(field, condition, locale)
        TableConditionOp.CONTAINS, TableConditionOp.STARTS_WITH -> {
            val comparison = if (condition.operation == TableConditionOp.CONTAINS) TableComparison.CONTAINS
            else TableComparison.STARTS_WITH
            val text = TableCell.Text(condition.value)
            val fieldLeaf = TablePredicate.Field(leaf(comparison).copy(value = text))
            if (condition.value.trim().isEmpty()) null else listOf(fieldLeaf)
        }
        TableConditionOp.IS_BLANK, TableConditionOp.IS_FILLED_IN, TableConditionOp.IS_YES, TableConditionOp.IS_NO,
        TableConditionOp.THIS_WEEK, TableConditionOp.THIS_MONTH, TableConditionOp.LAST_MONTH ->
            tablePlainPredicates(key, condition.operation)
        TableConditionOp.IS_ANY_OF -> condition.values.takeIf { it.isNotEmpty() }?.let { chosen ->
            listOf(TablePredicate.Field(leaf(TableComparison.ANY_OF).copy(values = chosen.map(TableCell::Text))))
        }
        TableConditionOp.IN_LAST -> condition.amount.toIntOrNull()?.takeIf { it > 0 }?.let { amount ->
            listOf(TablePredicate.Field(leaf(TableComparison.IN_LAST).copy(amount = amount, unit = "day")))
        }
        TableConditionOp.IN_TABLE, TableConditionOp.NOT_IN_TABLE -> condition.lookup?.let { lookup ->
            val comparison = if (condition.operation == TableConditionOp.IN_TABLE) TableComparison.IN_TABLE
            else TableComparison.NOT_IN_TABLE
            listOf(TablePredicate.Field(leaf(comparison).copy(table = lookup.table, column = lookup.column)))
        }
    }
}

/** Items joined by one word; one item is itself, none is nothing. */
private fun tableJoined(match: TableMatch, items: List<TablePredicate>): TablePredicate? = when {
    items.isEmpty() -> null
    items.size == 1 -> items.first()
    match == TableMatch.ALL -> TablePredicate.All(items)
    else -> TablePredicate.AnyOf(items)
}

/** "between" joins an "all" list as its two parts, an "any" list as one "and". */
private fun tablePlaced(predicates: List<TablePredicate>, container: TableMatch): List<TablePredicate> =
    if (predicates.size > 1 && container == TableMatch.ANY) listOf(TablePredicate.All(predicates)) else predicates

/** The filter the conditions are, or null when none is finished (`filterPredicate`). */
internal fun tableFilterPredicate(
    draft: TableFilterDraft, fields: Map<String, TableQueryField>, locale: Locale,
): TablePredicate? {
    var items = emptyList<TablePredicate>()
    fun placed(conditions: List<TableCondition>, match: TableMatch): List<TablePredicate> {
        var placed = emptyList<TablePredicate>()
        for (condition in conditions) {
            val field = fields[condition.field] ?: continue
            val predicates = tableConditionPredicates(condition, field, locale) ?: continue
            placed = placed + tablePlaced(predicates, match)
        }
        return placed
    }
    for (item in draft.items) {
        when (item) {
            is TableFilterItem.Condition -> items = items + placed(listOf(item.condition), draft.match)
            is TableFilterItem.Group -> tableJoined(item.group.match, placed(item.group.conditions, item.group.match))
                ?.let { items = items + it }
        }
    }
    return tableJoined(draft.match, items)
}

/** `at least` then `at most` on one number or date field: "between" (`betweenPair`). */
private fun tableIsBetween(
    first: TablePredicate, second: TablePredicate, fields: Map<String, TableQueryField>,
): Boolean {
    val from = (first as? TablePredicate.Field)?.leaf ?: return false
    val until = (second as? TablePredicate.Field)?.leaf ?: return false
    if (from.comparison != TableComparison.AT_LEAST || until.comparison != TableComparison.AT_MOST) return false
    if (from.field != until.field) return false
    val type = fields[from.field]?.style?.type ?: return false
    return type.isNumber || type.isTime
}

/** Two leaves as one "between" condition. */
private fun tableBetweenCondition(first: TablePredicate, second: TablePredicate): TableCondition? {
    val from = (first as? TablePredicate.Field)?.leaf ?: return null
    val until = (second as? TablePredicate.Field)?.leaf ?: return null
    val value = from.value ?: return null
    val end = until.value ?: return null
    return TableCondition(
        field = from.field, operation = TableConditionOp.BETWEEN, value = tableCellText(value),
        upper = tableCellText(end),
    )
}

/** The condition a comparison leaf is: one of the six comparisons, or "is yes" or "is no" on a Yes/No field. */
private fun tableComparisonCondition(
    leaf: TableFieldPredicate, field: TableQueryField, text: String,
): TableCondition? {
    if (field.style.type == TableColumnType.BOOLEAN && leaf.comparison == TableComparison.EQUALS) {
        val flag = leaf.value?.isOn ?: return null
        val word = if (flag) TableConditionOp.IS_YES else TableConditionOp.IS_NO
        return TableCondition(field = field.key, operation = word)
    }
    val word = tableComparisonWords[leaf.comparison] ?: return null
    return TableCondition(
        field = field.key, operation = word, value = text,
        matchCapitals = field.style.kind == TableColumnKind.TEXT && leaf.caseInsensitive != true,
    )
}

/** The condition a time leaf is: "in the last … days", this week, this month or last month. */
private fun tableTimeCondition(leaf: TableFieldPredicate, key: String): TableCondition? = when (leaf.comparison) {
    TableComparison.IN_LAST -> leaf.amount?.takeIf { it > 0 && leaf.unit == "day" }
        ?.let { TableCondition(field = key, operation = TableConditionOp.IN_LAST, amount = it.toString()) }
    TableComparison.IN_CURRENT -> when (leaf.unit) {
        "week" -> TableCondition(field = key, operation = TableConditionOp.THIS_WEEK)
        "month" -> TableCondition(field = key, operation = TableConditionOp.THIS_MONTH)
        else -> null
    }
    TableComparison.IN_PREVIOUS ->
        if (leaf.unit == "month") TableCondition(field = key, operation = TableConditionOp.LAST_MONTH) else null
    else -> null
}

/** One leaf as a condition; null when the sheet has no row for it (`leafCondition`). */
private fun tableLeafCondition(leaf: TableFieldPredicate, fields: Map<String, TableQueryField>): TableCondition? {
    val field = fields[leaf.field] ?: return null
    val key = field.key
    val text = leaf.value?.let(::tableCellText) ?: ""
    val textual = field.style.kind == TableColumnKind.TEXT
    val condition = when (leaf.comparison) {
        TableComparison.EQUALS, TableComparison.IS_NOT, TableComparison.MORE_THAN, TableComparison.AT_LEAST,
        TableComparison.LESS_THAN, TableComparison.AT_MOST -> tableComparisonCondition(leaf, field, text)
        TableComparison.CONTAINS, TableComparison.STARTS_WITH -> TableCondition(
            field = key,
            operation = if (leaf.comparison == TableComparison.CONTAINS) TableConditionOp.CONTAINS
            else TableConditionOp.STARTS_WITH,
            value = text, matchCapitals = leaf.caseInsensitive != true,
        )
        TableComparison.IS_NULL -> TableCondition(field = key, operation = TableConditionOp.IS_BLANK)
        TableComparison.IS_NOT_NULL -> TableCondition(field = key, operation = TableConditionOp.IS_FILLED_IN)
        // The sheet has no row for "is none of": such a filter stays as it is.
        TableComparison.NONE_OF -> null
        TableComparison.ANY_OF -> if (field.style.type != TableColumnType.CHOICE) null else TableCondition(
            field = key, operation = TableConditionOp.IS_ANY_OF,
            values = (leaf.values ?: emptyList()).map(::tableCellText),
        )
        TableComparison.IN_LAST, TableComparison.IN_CURRENT, TableComparison.IN_PREVIOUS ->
            tableTimeCondition(leaf, key)
        TableComparison.IN_TABLE, TableComparison.NOT_IN_TABLE -> {
            val table = leaf.table ?: return null
            val column = leaf.column ?: return null
            TableCondition(
                field = key,
                operation = if (leaf.comparison == TableComparison.IN_TABLE) TableConditionOp.IN_TABLE
                else TableConditionOp.NOT_IN_TABLE,
                lookup = TableLookup(table = table, column = column),
                matchCapitals = textual && leaf.caseInsensitive != true,
            )
        }
    } ?: return null
    return if (tableConditionOps(field.style.type).contains(condition.operation)) condition else null
}

/** The conditions of one list, a group's or the root's; null when one of them cannot be drawn. */
private fun tableListConditions(
    nodes: List<TablePredicate>, container: TableMatch, fields: Map<String, TableQueryField>, groups: Boolean,
): List<TableFilterItem>? {
    val out = mutableListOf<TableFilterItem>()
    var index = 0
    while (index < nodes.size) {
        val node = nodes[index]
        val next = nodes.getOrNull(index + 1)
        if (container == TableMatch.ALL && next != null && tableIsBetween(node, next, fields)) {
            out.add(TableFilterItem.Condition(tableBetweenCondition(node, next) ?: return null))
            index += 2
            continue
        }
        when (node) {
            is TablePredicate.Field ->
                out.add(TableFilterItem.Condition(tableLeafCondition(node.leaf, fields) ?: return null))
            is TablePredicate.Not -> return null
            is TablePredicate.All, is TablePredicate.AnyOf -> {
                val isAll = node is TablePredicate.All
                val items = if (isAll) (node as TablePredicate.All).items else (node as TablePredicate.AnyOf).items
                val match = if (isAll) TableMatch.ALL else TableMatch.ANY
                val between = isAll && container == TableMatch.ANY && items.size == 2
                    && tableIsBetween(items[0], items[1], fields)
                if (between) {
                    out.add(TableFilterItem.Condition(tableBetweenCondition(items[0], items[1]) ?: return null))
                } else {
                    if (!groups) return null
                    val inner = tableListConditions(items, match, fields, false) ?: return null
                    out.add(
                        TableFilterItem.Group(
                            TableConditionGroup(
                                match = match,
                                conditions = inner.mapNotNull { (it as? TableFilterItem.Condition)?.condition },
                            ),
                        ),
                    )
                }
            }
        }
        index += 1
    }
    return out
}

/** The conditions a filter is, for the sheet; null when that cannot draw it: a "not", a group
 * inside a group, an operator it has no words for. Such a filter stays as it is (`filterDraftOf`). */
internal fun tableFilterDraft(
    predicate: TablePredicate?, fields: Map<String, TableQueryField>,
): TableFilterDraft? {
    fun drawn(items: List<TablePredicate>, match: TableMatch): TableFilterDraft? =
        tableListConditions(items, match, fields, true)?.let { TableFilterDraft(match, it) }
    return when (predicate) {
        null -> TableFilterDraft()
        is TablePredicate.Field -> tableLeafCondition(predicate.leaf, fields)?.let {
            TableFilterDraft(match = TableMatch.ALL, items = listOf(TableFilterItem.Condition(it)))
        }
        is TablePredicate.Not -> null
        is TablePredicate.All -> drawn(predicate.items, TableMatch.ALL)
        is TablePredicate.AnyOf -> drawn(predicate.items, TableMatch.ANY)
    }
}

/** "Show these rows": the rows a refusal or a history entry names, the first 100 (`rowIdsPredicate`). */
internal fun tableRowIdsPredicate(ids: List<String>): TablePredicate {
    val chosen = ids.take(100).map(TableCell::Text)
    return TablePredicate.Field(TableFieldPredicate(field = "id", comparison = TableComparison.ANY_OF, values = chosen))
}
