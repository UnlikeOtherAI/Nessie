package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** The inside of the Filter sheet: the conditions, all or any of which rows have to match, with
 * one level of groups (`FilterEditor`). A condition's editors open under its row. Apply runs what
 * is finished; a condition still being typed matches nothing until it is. */
@Composable
internal fun TableFilterEditor(session: PageSession, holder: TableFilterDraftModel) {
    LaunchedEffect(holder) { holder.loadTables() }
    if (holder.undrawable) {
        // A filter the sheet cannot draw stays as it is; the person can clear it and start again.
        TableStack {
            NessieText(session.tables("query.filter.undrawable"), color = NessieColorRole.InkMuted)
            NessieButton(
                session.tables("query.filter.clear"),
                onClick = {
                    holder.undrawable = false
                    holder.draft = TableFilterDraft()
                },
                variant = NessieButtonVariant.Secondary,
            )
        }
        return
    }
    val draft = holder.draft
    TableStack {
        NessieText(
            session.tables("query.filter.match", "choice" to draft.match.word),
            role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
        )
        TableMatchControl(session, draft.match) { holder.setMatch(it, null) }
        if (draft.items.isEmpty()) {
            NessieText(session.tables("query.filter.none"), color = NessieColorRole.InkSubtle)
        }
    }
    draft.items.forEach { item ->
        key(item.id) {
            when (item) {
                is TableFilterItem.Condition -> TableConditionRow(session, holder, item.condition)
                is TableFilterItem.Group -> TableGroupEditor(session, holder, item.group)
            }
        }
    }
    TableStack {
        NessieButtonRow {
            NessieButton(
                session.tables("query.filter.addCondition"), onClick = { holder.addCondition(null) },
                icon = NessieIconName.Plus, variant = NessieButtonVariant.Tinted,
            )
            NessieButton(
                session.tables("query.filter.addGroup"), onClick = holder::addGroup,
                icon = NessieIconName.Plus, variant = NessieButtonVariant.Tinted,
            )
        }
    }
}

@Composable
private fun TableMatchControl(session: PageSession, match: TableMatch, set: (TableMatch) -> Unit) {
    NessieSegmentedControl(
        session.tables("query.filter.matchLabel"), match, onChange = set,
        options = TableMatch.entries.map { NessieOption(it, session.tablesWord("query.filter.", it.word)) },
    )
}

/** One group: the conditions inside it, any or all of which have to match. */
@Composable
private fun TableGroupEditor(session: PageSession, holder: TableFilterDraftModel, group: TableConditionGroup) {
    TableStack {
        NessieText(
            session.tables("query.filter.groupMatch", "choice" to group.match.word),
            role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
        )
        TableMatchControl(session, group.match) { holder.setMatch(it, group.id) }
    }
    group.conditions.forEach { condition ->
        key(condition.id) { TableConditionRow(session, holder, condition) }
    }
    TableStack {
        NessieButton(
            session.tables("query.filter.addCondition"), onClick = { holder.addCondition(group.id) },
            icon = NessieIconName.Plus, variant = NessieButtonVariant.Tinted, size = NessieButtonSize.Compact,
        )
        NessieLink(
            session.tables("query.filter.removeGroup"), onClick = { holder.remove(group.id) },
            icon = NessieIconName.Trash, destructive = true,
        )
    }
}

@Composable
private fun TableConditionRow(session: PageSession, holder: TableFilterDraftModel, condition: TableCondition) {
    val field = holder.fields[condition.field]
    NessieListRow(
        field?.name ?: condition.field,
        subtitle = session.tablesConditionPhrase(condition, holder.fields, holder.tableNames),
        accessory = NessieRowAccessory.Chevron, subtitleLines = 3,
        onClick = { holder.editing = if (holder.editing == condition.id) null else condition.id },
    )
    if (holder.editing != condition.id) return
    TableStack {
        if (field != null) {
            NessieFormField(session.tables("query.filter.column")) {
                NessieSelect(
                    session.tables("query.filter.column"), condition.field,
                    onChange = { key ->
                        holder.fields[key]?.let { next ->
                            holder.update(condition.id) { TableCondition(next).copy(id = it.id) }
                        }
                    },
                    options = holder.pickable.map { NessieOption(it.key, it.name) },
                )
            }
            NessieFormField(session.tables("query.filter.operator")) {
                NessieSelect(
                    session.tables("query.filter.operator"), condition.operation,
                    onChange = { operation -> holder.update(condition.id) { it.changing(operation) } },
                    options = tableConditionOps(field.style.type).map {
                        NessieOption(it, session.tablesWord("query.filter.op.", it.wire))
                    },
                )
            }
            TableValueEditor(session, holder, condition, field)
        }
        NessieLink(
            session.tables("query.filter.remove"), onClick = { holder.remove(condition.id) },
            icon = NessieIconName.Trash, destructive = true,
        )
    }
}

/** What a condition compares with. */
@Composable
private fun TableValueEditor(
    session: PageSession, holder: TableFilterDraftModel, condition: TableCondition, field: TableQueryField,
) {
    val id = condition.id
    val value: (String) -> Unit = { next -> holder.update(id) { it.copy(value = next) } }
    val upper: (String) -> Unit = { next -> holder.update(id) { it.copy(upper = next) } }
    when (condition.operation) {
        TableConditionOp.EQUALS, TableConditionOp.IS_NOT, TableConditionOp.MORE_THAN, TableConditionOp.AT_LEAST,
        TableConditionOp.LESS_THAN, TableConditionOp.AT_MOST ->
            TableValueField(session, session.tables("query.filter.value"), field, condition.value, value)
        TableConditionOp.BETWEEN -> {
            TableValueField(session, session.tables("query.filter.from"), field, condition.value, value)
            TableValueField(session, session.tables("query.filter.to"), field, condition.upper, upper)
        }
        TableConditionOp.CONTAINS, TableConditionOp.STARTS_WITH -> {
            NessieFormField(session.tables("query.filter.value")) {
                NessieTextField(condition.value, value, session.tables("query.filter.value"))
            }
            NessieSwitchRow(
                session.tables("query.filter.matchCapitals"), condition.matchCapitals,
                onChange = { next -> holder.update(id) { it.copy(matchCapitals = next) } },
            )
        }
        TableConditionOp.IS_ANY_OF -> field.style.choices.forEach { choice ->
            NessieChoiceRow(
                choice.label, isSelected = choice.code in condition.values,
                onClick = {
                    holder.update(id) {
                        val next = if (choice.code in it.values) it.values - choice.code else it.values + choice.code
                        it.copy(values = next)
                    }
                },
                kind = NessieChoiceKind.Multiple,
            )
        }
        TableConditionOp.IN_LAST -> NessieFormField(session.tables("query.filter.amount")) {
            NessieTextField(
                condition.amount, { next -> holder.update(id) { it.copy(amount = next) } },
                session.tables("query.filter.amount"),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
        }
        TableConditionOp.IN_TABLE, TableConditionOp.NOT_IN_TABLE ->
            TableLookupEditor(session, holder, condition, field)
        TableConditionOp.IS_BLANK, TableConditionOp.IS_FILLED_IN, TableConditionOp.IS_YES, TableConditionOp.IS_NO,
        TableConditionOp.THIS_WEEK, TableConditionOp.THIS_MONTH, TableConditionOp.LAST_MONTH -> Unit
    }
}

/** The day a date picker shows for a `YYYY-MM-DD` value, in the phone's own time zone. */
internal fun tablePickedDay(raw: String): Date? =
    if (tableCalendarDay(raw) == null) null else SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).parse(raw)

/** A value in the column's own editor: a picker for a date, a menu for a choice, a field for the rest. */
@Composable
private fun TableValueField(
    session: PageSession, title: String, field: TableQueryField, text: String, set: (String) -> Unit,
) {
    val type = field.style.type
    NessieFormField(title) {
        when (type) {
            TableColumnType.DATE -> NessieDateField(
                title, tablePickedDay(text) ?: Date(),
                onChange = { set(SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(it)) },
                locale = session.copy.locale,
            )
            TableColumnType.INSTANT -> NessieDateField(
                title, parseTime(text) ?: Date(), onChange = { set(tableInstantString(it)) },
                mode = NessieDateMode.DateTime, locale = session.copy.locale,
            )
            TableColumnType.CHOICE -> NessieSelect(
                title, text.ifEmpty { null }, onChange = set,
                options = field.style.choices.map { NessieOption(it.code, it.label) },
            )
            else -> NessieTextField(
                text, set, title,
                keyboardOptions = KeyboardOptions(
                    keyboardType = when (type) {
                        TableColumnType.INTEGER, TableColumnType.DECIMAL -> KeyboardType.Decimal
                        TableColumnType.EMAIL -> KeyboardType.Email
                        TableColumnType.PHONE -> KeyboardType.Phone
                        else -> KeyboardType.Text
                    },
                ),
            )
        }
    }
}

/** "is in another table's column": which table, and which of its columns of the same kind. */
@Composable
private fun TableLookupEditor(
    session: PageSession, holder: TableFilterDraftModel, condition: TableCondition, field: TableQueryField,
) {
    val scope = rememberCoroutineScope()
    val problem = holder.lookupProblem
    if (problem != null) {
        NessieErrorState(
            problem, layout = NessieStateLayout.Inline, onRetry = { scope.launch { holder.loadTables() } },
        )
        return
    }
    if (holder.tables.isEmpty()) {
        NessieText(session.tables("query.filter.noOtherTables"), color = NessieColorRole.InkMuted)
        return
    }
    val lookup = condition.lookup
    NessieFormField(session.tables("query.filter.otherTable")) {
        NessieSelect(
            session.tables("query.filter.chooseTable"), lookup?.table,
            onChange = { key -> holder.update(condition.id) { it.copy(lookup = TableLookup(key, "")) } },
            options = holder.tables.map { NessieOption(it.key, it.name) },
        )
    }
    if (lookup == null || lookup.table.isEmpty()) return
    LaunchedEffect(lookup.table) { holder.loadColumns(lookup.table) }
    val sameKind = holder.lookupColumns[lookup.table].orEmpty().filter {
        !it.isRemoved && it.kind == field.style.kind
    }
    NessieFormField(session.tables("query.filter.otherColumn")) {
        NessieSelect(
            session.tables("query.filter.chooseColumn"), lookup.column.ifEmpty { null },
            onChange = { column ->
                holder.update(condition.id) { it.copy(lookup = TableLookup(lookup.table, column)) }
            },
            options = sameKind.map { NessieOption(it.key, it.name) },
        )
    }
}
