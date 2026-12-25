package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*

/** The most columns a list names: past the first few hundred nobody reads it. */
internal const val DOCS_SHEET_NAMED_COLUMNS = 256

/**
 * What one column lets through: some of its values, or a condition. Nothing is filtered until it is applied.
 * The same page lives in ios/Docs/DocsSheetFilterForm.swift.
 */
@Composable
internal fun DocsSheetFilterForm(sheet: DocsSheetSession, close: () -> Unit) {
    val session = sheet.page
    val range = sheet.filterable
    var column by remember { mutableIntStateOf(sheet.selection.left.coerceIn(range.left, range.right)) }
    LaunchedEffect(Unit) { sheet.readHeadings(range) }
    fun sort(descending: Boolean) {
        sheet.sort(range, listOf(DocsSheetSortKey(column, descending)), hasHeader = true)
        close()
    }
    NessiePageMargin {
        NessieFormField(session.sheets("filter.column")) {
            NessieSelect(
                session.sheets("filter.column"), column, { column = it },
                (range.left..minOf(range.right, range.left + DOCS_SHEET_NAMED_COLUMNS - 1)).map {
                    NessieOption(it, sheet.heading(it, range))
                },
            )
        }
    }
    NessiePageMargin {
        Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            NessieButton(
                session.sheets("sort.up"), { sort(false) }, icon = NessieIconName.ArrowDownAZ,
                size = NessieButtonSize.Compact, enabled = !sheet.isMoving,
            )
            NessieButton(
                session.sheets("sort.down"), { sort(true) }, icon = NessieIconName.Sort,
                size = NessieButtonSize.Compact, enabled = !sheet.isMoving,
            )
        }
    }
    key(column) { DocsSheetCriterionForm(sheet, range, column, close) }
}

@Composable
private fun DocsSheetCriterionForm(
    sheet: DocsSheetSession, range: NessieSheetRange, column: Int, close: () -> Unit,
) {
    val session = sheet.page
    val kept = remember { sheet.filter?.columns?.get(column) }
    val condition = kept as? DocsSheetCriterion.Condition
    var byCondition by remember { mutableStateOf(condition != null) }
    var op by remember { mutableStateOf(condition?.op ?: DocsSheetCondition.Contains) }
    var first by remember { mutableStateOf(condition?.first.orEmpty()) }
    var second by remember { mutableStateOf(condition?.second.orEmpty()) }
    var values by remember { mutableStateOf<List<String>?>(null) }
    var isTruncated by remember { mutableStateOf(false) }
    var chosen by remember { mutableStateOf(emptySet<String>()) }
    var blanks by remember { mutableStateOf(true) }
    var failed by remember { mutableStateOf(false) }
    var revision by remember { mutableIntStateOf(0) }

    // Every value of the column under its heading, the rows the filter hides included.
    LaunchedEffect(revision) {
        failed = false
        if (range.bottom == range.top) {
            values = emptyList()
            return@LaunchedEffect
        }
        try {
            val block = NessieSheetRange(range.top + 1, column, range.bottom, column)
            val found = sheet.read(sheet.path.values(sheet.sheet, block))
            val listed = found.optJSONArray("values")
            val all = (0 until (listed?.length() ?: 0)).map { listed?.optString(it).orEmpty() }
            isTruncated = found.optBoolean("truncated")
            val known = kept as? DocsSheetCriterion.Values
            chosen = (known?.values ?: all).toSet()
            blanks = known?.blanks ?: true
            values = all
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failed = true
        }
    }

    NessiePageMargin {
        NessieSegmentedControl(
            session.sheets("filter.kind"), byCondition, { byCondition = it },
            listOf(
                NessieOption(false, session.sheets("filter.byValues")),
                NessieOption(true, session.sheets("filter.byCondition")),
            ),
        )
    }
    if (byCondition) {
        DocsSheetConditionFields(session, op, { op = it }, first, { first = it }, second, { second = it })
    } else if (failed) {
        NessieErrorState(session.sheets("loadFailed"), layout = NessieStateLayout.Inline, onRetry = { revision += 1 })
    } else {
        DocsSheetValueList(
            session, values, isTruncated, chosen, { chosen = it }, blanks, { blanks = it },
        )
    }
    NessiePageMargin {
        NessieButton(
            session.sheets("filter.apply"), {
                val criterion = if (byCondition) DocsSheetCriterion.Condition(op, first, second)
                    else DocsSheetCriterion.Values(chosen.sorted(), blanks)
                sheet.setFilter(column, criterion)
                close()
            },
            variant = NessieButtonVariant.Primary, fullWidth = true,
            enabled = !sheet.isMoving && (byCondition || values != null),
        )
    }
    if (kept != null) {
        NessiePageMargin {
            NessieButton(
                session.sheets("filter.clear"), {
                    sheet.setFilter(column, null)
                    close()
                },
                fullWidth = true, enabled = !sheet.isMoving,
            )
        }
    }
}

@Composable
private fun DocsSheetConditionFields(
    session: PageSession, op: DocsSheetCondition, choose: (DocsSheetCondition) -> Unit,
    first: String, typeFirst: (String) -> Unit, second: String, typeSecond: (String) -> Unit,
) {
    NessiePageMargin {
        NessieFormField(session.sheets("filter.condition")) {
            NessieSelect(
                session.sheets("filter.condition"), op, choose,
                DocsSheetCondition.entries.map { NessieOption(it, session.sheets("condition." + it.word)) },
            )
        }
    }
    if (op.operands > 0) {
        NessiePageMargin {
            NessieFormField(session.sheets("filter.value")) {
                NessieTextField(first, typeFirst, session.sheets("filter.value"))
            }
        }
    }
    if (op.operands > 1) {
        NessiePageMargin {
            NessieFormField(session.sheets("filter.andValue")) {
                NessieTextField(second, typeSecond, session.sheets("filter.andValue"))
            }
        }
    }
}

@Composable
private fun DocsSheetValueList(
    session: PageSession, values: List<String>?, isTruncated: Boolean, chosen: Set<String>,
    choose: (Set<String>) -> Unit, blanks: Boolean, chooseBlanks: (Boolean) -> Unit,
) {
    var search by remember { mutableStateOf("") }
    NessiePageMargin { NessieSearchField(search, { search = it }, placeholder = session.sheets("filter.search")) }
    if (values == null) {
        NessieSpinner()
        return
    }
    val narrowed = remember(values, search) { values.filter { it.contains(search.trim(), ignoreCase = true) } }
    NessiePageMargin {
        Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
            NessieButton(
                session.sheets("filter.selectAll"), { choose(chosen + narrowed) }, size = NessieButtonSize.Compact,
            )
            NessieButton(
                session.sheets("filter.selectNone"), { choose(chosen - narrowed.toSet()) },
                size = NessieButtonSize.Compact,
            )
        }
    }
    if (isTruncated) NessiePageMargin { NessieNotice(session.sheets("filter.truncated"), tone = NessieTone.Info) }
    if (narrowed.isEmpty() && search.isNotBlank()) {
        NessiePageMargin {
            NessieText(
                session.sheets("filter.noValues"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
            )
        }
    }
    NessieSection {
        narrowed.forEach { value ->
            NessieChoiceRow(
                value, value in chosen, { choose(if (value in chosen) chosen - value else chosen + value) },
                kind = NessieChoiceKind.Multiple,
            )
        }
        if (search.isBlank()) {
            NessieChoiceRow(
                session.sheets("filter.blanks"), blanks, { chooseBlanks(!blanks) },
                kind = NessieChoiceKind.Multiple,
            )
        }
    }
}

/** What the filter lets through, a chip for each column, with a way to take each away. */
@Composable
internal fun DocsSheetFilterChips(sheet: DocsSheetSession, filter: DocsSheetFilter) {
    val session = sheet.page
    val writes = sheet.canWrite
    val enabled = !sheet.isMoving
    NessieChipStrip {
        NessieText(
            session.sheets("filter.range", "range" to filter.range.name), role = NessieTextRole.Footnote,
            color = NessieColorRole.InkMuted, maxLines = 1,
        )
        for ((column, criterion) in filter.columns.toSortedMap()) {
            NessieChip(
                session.sheetFilterLabel(criterion, sheet.heading(column, filter.range)),
                icon = NessieIconName.Filter,
                onRemove = if (writes && enabled) ({ sheet.setFilter(column, null) }) else null,
            )
        }
        if (writes) {
            NessieButton(
                session.sheets("filter.reapply"), { sheet.reapplyFilter() }, icon = NessieIconName.Refresh,
                size = NessieButtonSize.Compact, enabled = enabled,
            )
            NessieButton(
                session.sheets("filter.clearAll"), { sheet.clearFilter() }, size = NessieButtonSize.Compact,
                enabled = enabled,
            )
        }
    }
}
