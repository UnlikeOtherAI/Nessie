package works.nessie.chat

// A condition, a sort and a measure in words, from the same sentences the web
// reads back (`sentence.ts`, `summary.ts`). A phone lists with commas; the
// words themselves are the sentence's own.

/** Which pair of words a sort uses: A to Z, smallest first, oldest first (`sortWords`). */
internal fun tablesSortWords(type: TableColumnType?): String = when {
    type?.isNumber == true -> "number"
    type?.isTime == true -> "date"
    else -> "text"
}

/** A sort in words: "Town A to Z", "Spend, largest first". */
internal fun PageSession.tablesSortPhrase(order: TableOrder, name: String, type: TableColumnType?): String =
    tablesWord("query.sentence.order.", tablesSortWords(type) + "_" + order.direction, "column" to name)

/** The name a measure shows: "Number of rows", "Total of Capacity" (`measureName`). */
internal fun PageSession.tablesMeasureName(measure: TableMeasure, fields: Map<String, TableQueryField>): String {
    val column = tableFieldName(measure.field ?: "", fields)
    return tablesWord("query.summarise.measure.", measure.operation.wire, "column" to column)
}

/** What a group is called: "Town", or "Added, by month" (`groupName`). */
internal fun PageSession.tablesGroupName(
    field: String, grain: String?, fields: Map<String, TableQueryField>,
): String {
    val column = tableFieldName(field, fields)
    if (grain == null) return column
    return tablesWord("query.summarise.grainName.", grain, "column" to column)
}

/** The sentence each comparison with a value reads (`COMPARISON_WORDS`). */
private val tablesPhraseWords = mapOf(
    TableConditionOp.EQUALS to "is", TableConditionOp.IS_NOT to "isNot",
    TableConditionOp.MORE_THAN to "moreThan", TableConditionOp.AT_LEAST to "atLeast",
    TableConditionOp.LESS_THAN to "lessThan", TableConditionOp.AT_MOST to "atMost",
)

/** One condition in words (`leafPhrase` and `conditionPhrase`). `tableNames` names the tables a lookup reads. */
internal fun PageSession.tablesConditionPhrase(
    condition: TableCondition, fields: Map<String, TableQueryField>, tableNames: Map<String, String> = emptyMap(),
): String {
    val field = fields[condition.field] ?: return condition.field
    val column = field.name
    fun value(text: String): String =
        tableScalarOf(field, text, copy.locale)?.let { tableCell(field.style, it) } ?: ""
    fun phrase(name: String, vararg values: Pair<String, Any?>): String =
        tablesWord("query.sentence.condition.", name, "column" to column, *values)
    // A text comparison that ignores capitals says so.
    fun exact(sentence: String): String =
        if (field.style.kind == TableColumnKind.TEXT && !condition.matchCapitals) {
            tables("query.sentence.condition.matchCapitals", "condition" to sentence)
        } else sentence
    return when (condition.operation) {
        TableConditionOp.EQUALS, TableConditionOp.IS_NOT, TableConditionOp.MORE_THAN, TableConditionOp.AT_LEAST,
        TableConditionOp.LESS_THAN, TableConditionOp.AT_MOST ->
            exact(phrase(tablesPhraseWords[condition.operation] ?: "is", "value" to value(condition.value)))
        TableConditionOp.BETWEEN -> phrase("between", "from" to value(condition.value), "to" to value(condition.upper))
        TableConditionOp.CONTAINS -> exact(phrase("contains", "value" to condition.value))
        TableConditionOp.STARTS_WITH -> exact(phrase("startsWith", "value" to condition.value))
        TableConditionOp.IS_BLANK -> phrase("isBlank")
        TableConditionOp.IS_FILLED_IN -> phrase("isFilledIn")
        TableConditionOp.IS_YES -> phrase("isYes")
        TableConditionOp.IS_NO -> phrase("isNo")
        TableConditionOp.IS_ANY_OF -> {
            val chosen = condition.values.joinToString(", ") { tableChoiceLabel(field.style, it) }
            exact(phrase("isAnyOf", "values" to chosen))
        }
        TableConditionOp.IN_LAST -> {
            val amount = condition.amount.toIntOrNull() ?: 0
            tablesWordCount(
                "query.sentence.condition.", "inLast_day", amount, "column" to column, "count" to amount,
            )
        }
        TableConditionOp.THIS_WEEK -> phrase("inCurrent_week")
        TableConditionOp.THIS_MONTH -> phrase("inCurrent_month")
        TableConditionOp.LAST_MONTH -> phrase("inPrevious_month")
        TableConditionOp.IN_TABLE, TableConditionOp.NOT_IN_TABLE -> {
            // The table a lookup reads, by its name; by its key when the name is not known here.
            val table = condition.lookup?.table ?: ""
            val word = if (condition.operation == TableConditionOp.IN_TABLE) "inTable" else "notInTable"
            exact(phrase(word, "table" to (tableNames[table] ?: table)))
        }
    }
}

/** The whole filter in words, a condition to a line; brackets around a group (`conditionPhrase`). */
internal fun PageSession.tablesFilterPhrases(
    filter: TablePredicate, fields: Map<String, TableQueryField>, tableNames: Map<String, String> = emptyMap(),
): List<String> {
    val draft = tableFilterDraft(filter, fields)
    // A filter the sheet cannot draw still says each of its conditions.
        ?: return tablesLeafPhrases(filter, fields)
    return draft.items.map { item ->
        when (item) {
            is TableFilterItem.Condition -> tablesConditionPhrase(item.condition, fields, tableNames)
            is TableFilterItem.Group -> "(" + item.group.conditions.joinToString(", ") {
                tablesConditionPhrase(it, fields, tableNames)
            } + ")"
        }
    }
}

private fun tablesLeafPhrases(predicate: TablePredicate, fields: Map<String, TableQueryField>): List<String> =
    when (predicate) {
        is TablePredicate.Field ->
            listOf(tableFieldName(predicate.leaf.field, fields) + " " + predicate.leaf.comparison.wire)
        is TablePredicate.All -> predicate.items.flatMap { tablesLeafPhrases(it, fields) }
        is TablePredicate.AnyOf -> predicate.items.flatMap { tablesLeafPhrases(it, fields) }
        is TablePredicate.Not -> tablesLeafPhrases(predicate.item, fields)
    }

/** What a metric of a summary is called, read from the metric itself (`outputName` for a measure). */
internal fun PageSession.tablesMetricName(metric: TableMetric, fields: Map<String, TableQueryField>): String {
    if (metric.operation == "count") {
        val leaf = (metric.filter as? TablePredicate.Field)?.leaf
        if (leaf != null && leaf.comparison == TableComparison.IS_NOT_NULL) {
            return tablesMeasureName(TableMeasure(TableMeasureOperation.FILLED, leaf.field), fields)
        }
        return tablesMeasureName(TableMeasure(TableMeasureOperation.COUNT, null), fields)
    }
    return tablesMeasureName(TableMeasure(TableMeasureOperation.of(metric.operation), metric.field), fields)
}

/** A summary's group as a person reads it: the column it groups by, and its name. */
internal data class TablesNamedGroup(val group: TableDimension, val name: String) {
    val field: String get() = group.field
}

/** A summary's groups, named: "Town", or "Added, by month". */
internal fun PageSession.tablesNamedGroups(
    summary: TableSummaryParts, fields: Map<String, TableQueryField>,
): List<TablesNamedGroup> = summary.dimensions.map {
    TablesNamedGroup(it, tablesGroupName(it.field, it.grain, fields))
}

/** Whether a question's plan answers in the panel: a count or a total with no grouping
 * (`answersInPanel`). Anything else is what the list shows. */
internal fun tablesAnswersInPanel(query: TableQueryDocument): Boolean {
    val aggregate = (query as? TableQueryDocument.Aggregate)?.query ?: return false
    return aggregate.dimensions.isEmpty() && aggregate.metrics.all { it.operation == "count" || it.operation == "sum" }
}

/** The summary part of an aggregate query; null for a page of records. */
private fun tablesSummaryOf(query: TableQueryDocument): TableSummaryParts? =
    (query as? TableQueryDocument.Aggregate)?.query?.let { TableSummaryParts(it.dimensions, it.metrics) }

/** "This will show the rows where …", and what else it does, sentence by sentence (`readBack`). */
internal fun PageSession.tablesReadBack(
    query: TableQueryDocument, fields: Map<String, TableQueryField>,
): List<String> {
    val summary = tablesSummaryOf(query)
    val lead = when {
        summary == null -> tables("query.sentence.lead.rows")
        tablesAnswersInPanel(query) -> tables("query.sentence.lead.count")
        else -> tables(
            "query.sentence.lead.measures",
            "measures" to summary.metrics.joinToString(", ") { tablesMetricName(it, fields) },
        )
    }
    val conditions = query.filter
    val first = if (conditions == null) {
        tablesWord("query.sentence.", "all", "lead" to lead)
    } else {
        tablesWord(
            "query.sentence.", "where", "lead" to lead,
            "conditions" to tablesFilterPhrases(conditions, fields).joinToString(", "),
        )
    }
    val sentences = mutableListOf(first)
    val search = query.search
    if (!search.isNullOrEmpty()) sentences.add(tables("query.sentence.search", "text" to search))
    if (summary != null && summary.dimensions.isNotEmpty()) {
        val named = tablesNamedGroups(summary, fields).joinToString(", ") { it.name }
        sentences.add(tables("query.sentence.groups", "groups" to named))
    }
    if (query.order.isNotEmpty()) {
        val orders = query.order.joinToString(", ") { order ->
            tablesSortPhrase(order, tablesOrderName(order, summary, fields), tablesOrderType(order, summary, fields))
        }
        sentences.add(tables("query.sentence.sort", "orders" to orders))
    }
    return sentences
}

/** What a sort names: a group, a measure, or a column of the rows. */
private fun PageSession.tablesOrderName(
    order: TableOrder, summary: TableSummaryParts?, fields: Map<String, TableQueryField>,
): String {
    val group = summary?.dimensions?.firstOrNull { it.id == order.field }
    if (group != null) return tablesGroupName(group.field, group.grain, fields)
    val metric = summary?.metrics?.firstOrNull { it.id == order.field }
    if (metric != null) return tablesMetricName(metric, fields)
    return tableFieldName(order.field, fields)
}

private fun tablesOrderType(
    order: TableOrder, summary: TableSummaryParts?, fields: Map<String, TableQueryField>,
): TableColumnType? {
    val metric = summary?.metrics?.firstOrNull { it.id == order.field }
    if (metric != null) {
        val field = metric.field ?: return TableColumnType.INTEGER
        return fields[field]?.style?.type
    }
    val group = summary?.dimensions?.firstOrNull { it.id == order.field }
    return fields[group?.field ?: order.field]?.style?.type
}

/** The answer a count or a total leaves in the panel: "434 rows where …" (`answerLine`). */
internal fun PageSession.tablesAnswerLines(
    query: TableQueryDocument, group: Map<String, TableCell>, fields: Map<String, TableQueryField>,
): List<String> {
    val summary = tablesSummaryOf(query) ?: return emptyList()
    val answers = summary.metrics.map { metric ->
        val value = group[metric.id] ?: TableCell.Empty
        val column = tableFieldName(metric.field ?: "", fields)
        if (metric.operation != "count") {
            tables("query.answer.sum", "value" to tableCellText(value), "column" to column)
        } else {
            val count = value.figure?.toInt() ?: 0
            val leaf = (metric.filter as? TablePredicate.Field)?.leaf
            if (leaf != null && leaf.comparison == TableComparison.IS_NOT_NULL) {
                tablesCount("query.answer.filled", count, "formatted" to tableCount(count), "column" to column)
            } else {
                tablesCount("query.answer.count", count, "formatted" to tableCount(count), "column" to column)
            }
        }
    }
    val lead = answers.joinToString(", ")
    val conditions = query.filter
    val first = if (conditions == null) {
        tablesWord("query.answer.", "all", "lead" to lead)
    } else {
        tablesWord(
            "query.answer.", "where", "lead" to lead,
            "conditions" to tablesFilterPhrases(conditions, fields).joinToString(", "),
        )
    }
    val search = query.search
    if (search.isNullOrEmpty()) return listOf(first)
    return listOf(first, tables("query.sentence.search", "text" to search))
}
