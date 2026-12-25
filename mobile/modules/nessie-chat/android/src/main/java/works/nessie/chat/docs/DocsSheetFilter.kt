package works.nessie.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.NessieSheetCell
import works.nessie.ui.NessieSheetRange

/** The web's conditions, in its order, by the name the server gives them. */
internal enum class DocsSheetCondition(val word: String, val operands: Int) {
    Empty("empty", 0), NotEmpty("notEmpty", 0), Contains("contains", 1), NotContains("notContains", 1),
    StartsWith("startsWith", 1), EndsWith("endsWith", 1), Equal("eq", 1), Unequal("ne", 1), Greater("gt", 1),
    GreaterOrEqual("gte", 1), Less("lt", 1), LessOrEqual("lte", 1), Between("between", 2),
}

/** What one column of a filter lets through. */
internal sealed interface DocsSheetCriterion {
    data class Values(val values: List<String>, val blanks: Boolean) : DocsSheetCriterion
    data class Condition(val op: DocsSheetCondition, val first: String, val second: String) : DocsSheetCriterion
}

/**
 * The filter of one sheet: the block it covers, its heading row included, and what each column lets through.
 * The same model lives in ios/Docs/DocsSheetFilter.swift.
 */
internal data class DocsSheetFilter(
    val range: NessieSheetRange, val columns: Map<Int, DocsSheetCriterion> = emptyMap(),
) {
    /** The whole model, as the server keeps it. Which rows it hides is the server's to say. */
    fun json(): JSONObject {
        val found = JSONObject()
        for ((column, criterion) in columns) {
            val item = when (criterion) {
                is DocsSheetCriterion.Values -> JSONObject().put("kind", "values")
                    .put("values", JSONArray(criterion.values)).put("blanks", criterion.blanks)
                is DocsSheetCriterion.Condition -> JSONObject().put("kind", "condition")
                    .put("op", criterion.op.word).put("value", criterion.first).apply {
                        if (criterion.op.operands == 2) put("value2", criterion.second)
                    }
            }
            found.put(column.toString(), item)
        }
        return JSONObject().put("range", DocsSheetRules.json(range)).put("columns", found)
            .put("hiddenRows", JSONArray()).put("appliedAtSeq", "0")
    }

    companion object {
        /** Null when the sheet has no filter. */
        fun of(value: JSONObject): DocsSheetFilter? {
            val range = docsSheetRange(value.obj("range")) ?: return null
            val found = value.obj("columns")
            val columns = mutableMapOf<Int, DocsSheetCriterion>()
            for (key in found.keys()) {
                val column = key.toIntOrNull() ?: continue
                val item = found.obj(key)
                if (item.text("kind") == "values") {
                    val listed = item.optJSONArray("values") ?: JSONArray()
                    val values = (0 until listed.length()).map { listed.optString(it) }
                    columns[column] = DocsSheetCriterion.Values(values, item.optBoolean("blanks"))
                } else {
                    val op = DocsSheetCondition.entries.firstOrNull { it.word == item.text("op") } ?: continue
                    columns[column] = DocsSheetCriterion.Condition(op, item.text("value"), item.text("value2"))
                }
            }
            return DocsSheetFilter(range, columns)
        }
    }
}

/** What a chip says about one column, in the words of the web's. */
internal fun PageSession.sheetFilterLabel(criterion: DocsSheetCriterion, name: String): String = when (criterion) {
    is DocsSheetCriterion.Values -> if (criterion.values.isEmpty()) {
        sheets("filter.blanksOnly", "column" to name)
    } else {
        val rest = criterion.values.size - 2
        sheets(
            "filter.values", "column" to name, "values" to criterion.values.take(2).joinToString(", "),
            "rest" to if (rest > 0) sheets("filter.more", "count" to rest) else "",
            "blanks" to if (criterion.blanks) sheets("filter.withBlanks") else "",
        )
    }
    is DocsSheetCriterion.Condition -> {
        val sign = sheets("operator." + criterion.op.word)
        when (criterion.op.operands) {
            0 -> sheets("filter.noValue", "column" to name, "operator" to sign)
            2 -> sheets(
                "filter.between", "column" to name, "first" to criterion.first, "second" to criterion.second,
            )
            else -> sheets("filter.oneValue", "column" to name, "operator" to sign, "value" to criterion.first)
        }
    }
}

internal suspend fun DocsSheetSession.readFilter(open: Int) {
    try {
        val found = DocsSheetFilter.of(read(path.filter(open)).obj("filter"))
        if (open != sheet) return
        filter = found
        if (found != null) readHeadings(found.range)
    } catch (error: CancellationException) {
        throw error
    } catch (error: Exception) {
        // Not knowing the filter costs its chips only; the rows it hides are part of the layout.
        android.util.Log.w("Docs", "the filter of a sheet could not be read", error)
    }
}

/** The heading row can be far above what is on the screen, and the chips and lists name columns by it. */
internal suspend fun DocsSheetSession.readHeadings(range: NessieSheetRange) {
    val right = minOf(range.right, range.left + DocsSheetRules.CELL_LIMIT - 1)
    try {
        val row = NessieSheetRange(range.top, range.left, range.top, right)
        val window = DocsSheetWindow.of(read(path.window(sheet, row)), fontSize)
        if (window.headSeq >= head) merge(window, whole = true)
    } catch (error: CancellationException) {
        throw error
    } catch (_: Exception) {
        // The columns are named by their letters instead.
    }
}

/** The block a new filter covers: what is selected, or the whole sheet. */
internal val DocsSheetSession.filterable: NessieSheetRange
    get() = filter?.range ?: DocsSheetRules.used(
        if (selection.isOneCell) NessieSheetRange(1, 1, rows, columns) else selection,
        layout?.usedRows ?: 1, layout?.usedColumns ?: 1,
    )

internal fun DocsSheetSession.letters(column: Int): String =
    page.sheets("columnNamed", "column" to NessieSheetCell.columnName(column))

/** What a column is called: its cell in the heading row, or its letters. */
internal fun DocsSheetSession.heading(column: Int, range: NessieSheetRange): String =
    cells[NessieSheetCell(range.top, column)]?.text?.trim().orEmpty().ifEmpty { letters(column) }

/** Null takes the criterion of that column away. */
internal fun DocsSheetSession.setFilter(column: Int, criterion: DocsSheetCriterion?) {
    val now = filter ?: DocsSheetFilter(filterable)
    val next = now.copy(
        columns = if (criterion == null) now.columns - column else now.columns + (column to criterion),
    )
    val address = path.filter(sheet)
    work({ page.exchange(address, "PUT", next.json()) })
}

internal fun DocsSheetSession.clearFilter() {
    val address = path.filter(sheet)
    work({ page.exchange(address, "DELETE") })
}

internal fun DocsSheetSession.reapplyFilter() {
    val address = path.filter(sheet) + "/reapply"
    work({ page.exchange(address, "POST", JSONObject()) })
}

/**
 * One change that is not the grid's own. It waits for the changes made before it, and everything is read again
 * after it. [then] gets what [run] answered.
 */
internal fun DocsSheetSession.work(run: suspend () -> JSONObject, then: (JSONObject) -> Unit = {}) {
    if (isWorking) return
    if (isOffline) {
        refusal = page.sheets("needsConnection")
        return
    }
    commit(moving = false)
    isWorking = true
    refusal = null
    reader.launch {
        try {
            while (!queue.isEmpty && !isOffline) delay(100)
            then(run())
            changed()
            refresh().join()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            refusal = page.sheets(
                if (error.refusedDefinitively) DocsSheetRules.refusal(error.refusalCode, error.refusalStatus)
                else "needsConnection",
            )
        } finally {
            isWorking = false
        }
    }
}
