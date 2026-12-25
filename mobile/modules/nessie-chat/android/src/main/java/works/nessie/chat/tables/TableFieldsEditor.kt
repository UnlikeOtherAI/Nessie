package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** The fields sheet's content: every column, or one column's editor. `changed` reads the table
 * again; `showRows` closes the sheet on the rows a refusal named. */
@Composable
internal fun TableFieldsEditor(
    session: PageSession,
    fields: TableFieldsModel,
    detail: TableDetail,
    changed: () -> Unit,
    showRows: (List<String>) -> Unit,
) {
    if (fields.mode == TableFieldsMode.Columns) {
        NessieSection {
            detail.liveColumns.forEach { column ->
                NessieListRow(
                    column.name,
                    subtitle = session.tablesWord("types.", column.style.type.wire + ".label"),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { fields.show(TableFieldsMode.Edit(column)) },
                )
            }
        }
        NessiePageMargin {
            NessieButton(
                session.tables("header.addColumn"), onClick = { fields.show(TableFieldsMode.Add) },
                icon = NessieIconName.Plus,
            )
        }
    } else {
        TableColumnEditor(session, fields, detail, changed, showRows)
    }
}

@Composable
private fun TableColumnEditor(
    session: PageSession,
    fields: TableFieldsModel,
    detail: TableDetail,
    changed: () -> Unit,
    showRows: (List<String>) -> Unit,
) {
    val draft = fields.draft
    val problems = if (fields.tried) draft.problems else emptyList()
    val editing = fields.editing
    LaunchedEffect(editing?.id, draft.type) { fields.readPreview(detail.table.rowCount) }

    TableStack {
        NessieFormField(session.tables("column.name"), isRequired = true) {
            NessieTextField(
                draft.name, { fields.change(draft.copy(name = it)) }, session.tables("column.name"),
                hasError = TableColumnDraftProblem.NAME in problems,
            )
        }
        TableColumnTypeFields(session, fields, problems)
        if (draft.type == TableColumnType.CHOICE) TableChoiceFields(session, fields, problems)
        NessieFormField(session.tables("column.description")) {
            NessieTextField(
                draft.description, { fields.change(draft.copy(description = it)) },
                session.tables("column.description"),
            )
        }
        NessieSwitchRow(
            session.tables("column.required"), draft.isRequired, { fields.change(draft.copy(isRequired = it)) },
        )
        NessieSwitchRow(
            session.tables("column.unique"), draft.isUnique, { fields.change(draft.copy(isUnique = it)) },
        )
        (fields.held as? TableColumnHeld.OnSwitch)?.let { held ->
            NessieNotice(held.sentence, tone = NessieTone.Danger) {
                if (held.rowIds.isNotEmpty()) {
                    NessieLink(session.tables("column.showRows"), onClick = { showRows(held.rowIds) })
                }
            }
        }
        if (editing != null) {
            NessieText(
                session.tables("column.agentsCall", "key" to editing.key),
                role = NessieTextRole.Footnote, color = NessieColorRole.InkSubtle,
            )
        }
        TableConvertNotice(session, fields, showRows)
        (fields.held as? TableColumnHeld.Other)?.let { NessieNotice(it.sentence, tone = NessieTone.Danger) }
        if (editing != null) TableColumnActions(session, fields, detail, editing, changed)
    }
}

@Composable
private fun TableColumnTypeFields(
    session: PageSession, fields: TableFieldsModel, problems: List<TableColumnDraftProblem>,
) {
    val draft = fields.draft
    NessieFormField(session.tables("column.type")) {
        NessieSelect(
            session.tables("column.type"), draft.type, { fields.change(draft.copy(type = it)) },
            TableColumnType.entries.map {
                NessieOption(
                    it, session.tablesWord("types.", it.wire + ".label"),
                    detail = session.tablesWord("types.", it.wire + ".gloss"),
                )
            },
        )
    }
    if (draft.type == TableColumnType.DECIMAL || draft.type == TableColumnType.INTEGER) {
        NessieFormField(session.tables("column.unit")) {
            NessieTextField(
                draft.unit, { fields.change(draft.copy(unit = it)) }, session.tables("column.unitPlaceholder"),
            )
        }
    }
    if (draft.type == TableColumnType.DECIMAL) {
        val wrong = TableColumnDraftProblem.SCALE in problems
        NessieFormField(
            session.tables("column.scale"), error = if (wrong) session.tables("column.problems.scale") else null,
        ) {
            NessieTextField(
                draft.scale, { fields.change(draft.copy(scale = it)) }, session.tables("column.scale"),
                hasError = wrong, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            )
        }
    }
}

@Composable
private fun TableChoiceFields(
    session: PageSession, fields: TableFieldsModel, problems: List<TableColumnDraftProblem>,
) {
    val draft = fields.draft
    val choices = draft.choices
    fun set(next: List<TableChoiceDraft>) = fields.change(draft.copy(choices = next))
    fun swap(from: Int, to: Int) {
        if (to !in choices.indices) return
        set(choices.toMutableList().also { it[from] = choices[to]; it[to] = choices[from] })
    }
    NessieFormField(
        session.tables("column.choices"),
        error = if (TableColumnDraftProblem.CHOICES in problems) session.tables("column.problems.choices") else null,
    ) {
        choices.forEachIndexed { index, choice ->
            val number = session.tables("column.choiceNumber", "number" to session.tableCount(index + 1))
            val named = choice.label.trim().ifEmpty { number }
            key(choice.key) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
                ) {
                    NessieTextField(
                        choice.label,
                        { label -> set(choices.map { if (it.key == choice.key) it.copy(label = label) else it }) },
                        number, Modifier.weight(1f),
                    )
                    NessieIconButton(
                        NessieIconName.ArrowUp, session.tables("column.moveUp", "label" to named),
                        onClick = { swap(index, index - 1) },
                    )
                    NessieIconButton(
                        NessieIconName.ArrowDown, session.tables("column.moveDown", "label" to named),
                        onClick = { swap(index, index + 1) },
                    )
                    NessieIconButton(
                        NessieIconName.X, session.tables("column.removeChoice", "label" to named),
                        onClick = { set(choices.filter { it.key != choice.key }) },
                    )
                }
            }
        }
        NessieLink(
            session.tables("column.addChoice"),
            onClick = { set(choices + TableChoiceDraft((choices.maxOfOrNull { it.key } ?: -1) + 1, null, "")) },
            icon = NessieIconName.Plus,
        )
    }
}

@Composable
private fun TableConvertNotice(session: PageSession, fields: TableFieldsModel, showRows: (List<String>) -> Unit) {
    val converting = fields.converting
    val preview = fields.preview
    if (converting != null) {
        val examples = converting.examples.take(5).joinToString(" · ") { "“" + tableCellText(it) + "”" }
        NessieNotice(
            session.tablesWordCount(
                "column.unconvertible.", fields.draft.type.wire, converting.count,
                "formatted" to session.tableCount(converting.count),
            ),
            tone = NessieTone.Warning,
        ) {
            if (examples.isNotEmpty()) {
                NessieText(examples, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            }
            if (converting.rowIds.isNotEmpty()) {
                NessieLink(session.tables("column.showRows"), onClick = { showRows(converting.rowIds) })
            }
        }
    } else if (fields.changedKind != null && preview != null && preview.rowsChecked > 0) {
        NessieText(
            session.tablesCount(
                "query.typePreview.allConvert", preview.rowsChecked,
                "formatted" to session.tableCount(preview.rowsChecked),
            ),
            role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted,
        )
    }
}

/** Move up, move down, and Remove column, which asks once. */
@Composable
private fun TableColumnActions(
    session: PageSession,
    fields: TableFieldsModel,
    detail: TableDetail,
    column: TableColumn,
    changed: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var asking by remember(column.id) { mutableStateOf(false) }
    val index = detail.liveColumns.indexOfFirst { it.id == column.id }
    fun move(by: Int) {
        scope.launch { if (fields.move(detail, column, by)) changed() }
    }
    if (index > 0) {
        NessieLink(
            session.tables("column.moveUp", "label" to column.name), onClick = { move(-1) },
            icon = NessieIconName.ArrowUp,
        )
    }
    if (index >= 0 && index < detail.liveColumns.size - 1) {
        NessieLink(
            session.tables("column.moveDown", "label" to column.name), onClick = { move(1) },
            icon = NessieIconName.ArrowDown,
        )
    }
    NessieLink(
        session.tables("header.remove"), onClick = { asking = true }, icon = NessieIconName.Trash,
        destructive = true,
    )
    NessieConfirm(
        isPresented = asking,
        title = session.tables("remove.title"),
        confirmTitle = session.tables("remove.confirm"),
        cancelTitle = session.tables("remove.keep"),
        onConfirm = {
            asking = false
            scope.launch {
                if (fields.remove(column)) {
                    changed()
                    fields.show(TableFieldsMode.Columns)
                }
            }
        },
        onDismiss = { asking = false },
        message = session.tables("remove.body", "name" to column.name),
    )
}
