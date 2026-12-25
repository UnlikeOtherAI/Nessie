package works.nessie.chat

import java.util.Calendar
import java.util.GregorianCalendar
import java.util.Locale
import java.util.TimeZone

// Tapping a summary's group opens its rows: one condition per grouping column, added to the filter
// (`summary-filter.ts` on the web).

/** The first day after the bucket that starts on `day` (`YYYY-MM-DD`). */
private fun tableNextBucketDay(day: String, grain: String): String? {
    val numbers = day.split('-').mapNotNull { it.toIntOrNull() }
    if (numbers.size != 3) return null
    val calendar = GregorianCalendar(TimeZone.getTimeZone("UTC"), Locale.ROOT)
    calendar.clear()
    calendar.set(numbers[0], numbers[1] - 1, numbers[2])
    when (grain) {
        "day" -> calendar.add(Calendar.DAY_OF_MONTH, 1)
        "week" -> calendar.add(Calendar.DAY_OF_MONTH, 7)
        "month" -> calendar.add(Calendar.MONTH, 1)
        "year" -> calendar.add(Calendar.YEAR, 1)
        else -> return null
    }
    return String.format(
        Locale.ROOT, "%04d-%02d-%02d", calendar.get(Calendar.YEAR), calendar.get(Calendar.MONTH) + 1,
        calendar.get(Calendar.DAY_OF_MONTH),
    )
}

private fun tableLeaf(field: String, comparison: TableComparison, value: TableCell? = null): TablePredicate =
    TablePredicate.Field(TableFieldPredicate(field = field, comparison = comparison, value = value))

/** The condition one group's value sets on its dimension; null when the value cannot be compared. */
private fun tableDimensionPredicate(
    dimension: TableDimension, value: TableCell, instantFields: Set<String>,
): TablePredicate? {
    val field = dimension.field
    if (value is TableCell.Empty) return tableLeaf(field, TableComparison.IS_NULL)
    val grain = dimension.grain ?: return tableLeaf(field, TableComparison.EQUALS, value)
    val start = value.text?.take(10) ?: return null
    val end = tableNextBucketDay(start, grain) ?: return null
    val midnight = if (field in instantFields) "T00:00:00Z" else ""
    return TablePredicate.All(
        listOf(
            tableLeaf(field, TableComparison.AT_LEAST, TableCell.Text(start + midnight)),
            tableLeaf(field, TableComparison.LESS_THAN, TableCell.Text(end + midnight)),
        ),
    )
}

/** The filter that shows one group's rows; null when a value cannot be compared and the summary stays. */
internal fun tableGroupFilter(
    filter: TablePredicate?, dimensions: List<TableDimension>, group: Map<String, TableCell>,
    instantFields: Set<String>,
): TablePredicate? {
    val conditions = dimensions.map {
        tableDimensionPredicate(it, group[it.id] ?: TableCell.Empty, instantFields) ?: return null
    }
    val items = (if (filter is TablePredicate.All) filter.items else listOfNotNull(filter)) + conditions
    return if (items.isEmpty()) null else items.singleOrNull() ?: TablePredicate.All(items)
}
