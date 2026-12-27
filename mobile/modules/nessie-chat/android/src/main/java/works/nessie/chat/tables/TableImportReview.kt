package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/** "Check the columns": every column of the file, for a new table or into the one that exists. */
@Composable
internal fun TableImportReview(
    session: PageSession, model: TableImportModel, proposal: TableImportProposal, onHeadings: (Boolean) -> Unit,
) {
    TableStack {
        TableImportHeading(session, model, proposal, onHeadings)
        var find by remember { mutableStateOf("") }
        val wanted = find.trim()
        fun matches(vararg names: String) =
            wanted.isEmpty() || names.any { it.contains(wanted, ignoreCase = true) }
        val into = model.into
        TableImportColumnTools(session, model, find) { find = it }
        if (into != null) {
            TableImportUnmatched(session, model, into)
            model.drafts.filter { matches(it.label) }.forEach {
                key(it.source) { TableImportTargetField(session, model, it, into) }
            }
        } else {
            val problems = if (model.tried) tableImportProblems(model.drafts) else emptyMap()
            model.drafts.filter { matches(it.label, it.name) }.forEach {
                key(it.source) { TableImportColumnFields(session, model, it, problems[it.source]) }
            }
            NessieFormField(session.tables("transfer.import.columns.tableName"), isRequired = true) {
                NessieTextField(
                    model.name, { model.name = it }, session.tables("transfer.import.columns.tableName"),
                )
            }
            NessieFormField(session.tables("audience.label")) {
                TableAudiencePicker(session, model.audience, { model.audience = it }, model.choices)
            }
        }
        if (model.tried && model.mapping().length() == 0) {
            NessieNotice(session.tables("transfer.import.columns.noneIncluded"), tone = NessieTone.Danger)
        }
    }
}

@Composable
private fun TableImportHeading(
    session: PageSession, model: TableImportModel, proposal: TableImportProposal, onHeadings: (Boolean) -> Unit,
) {
    val rows = session.tablesCount(
        "transfer.import.rowCount", proposal.rowCount, "formatted" to session.tableCount(proposal.rowCount),
    )
    val columns = session.tablesCount(
        "transfer.import.columnCount", proposal.columns.size,
        "formatted" to session.tableCount(proposal.columns.size),
    )
    NessieText(session.tables("transfer.import.columns.title"), role = NessieTextRole.Heading)
    NessieText(
        session.tables(
            "transfer.import.columns.read", "rows" to rows, "columns" to columns, "file" to proposal.source.name,
        ),
        role = NessieTextRole.Label, color = NessieColorRole.InkMuted,
    )
    model.into?.let {
        NessieText(
            session.tables("transfer.import.into.adding", "name" to it.table.name),
            role = NessieTextRole.Label, color = NessieColorRole.InkMuted,
        )
    }
    NessieSwitchRow(
        session.tables("transfer.import.columns.firstRowIsHeadings"), proposal.firstRowIsHeadings,
        onHeadings,
        lockedReason = if (model.busy) session.tables("transfer.import.progress.title") else null,
    )
}

/** The web draws part of these sentences strong; here the sentence is one line of text. */
private fun tableImportPlain(sentence: String): String = sentence.replace("<strong>", "").replace("</strong>", "")

/** Include all or none, Find a column, and how many columns will be imported. */
@Composable
private fun TableImportColumnTools(
    session: PageSession, model: TableImportModel, find: String, setFind: (String) -> Unit,
) {
    if (model.into == null) {
        NessieButtonRow {
            NessieButton(
                session.tables("transfer.import.columns.includeAll"),
                onClick = { model.includeEvery(true) }, size = NessieButtonSize.Compact,
            )
            NessieButton(
                session.tables("transfer.import.columns.includeNone"),
                onClick = { model.includeEvery(false) }, size = NessieButtonSize.Compact,
            )
        }
    }
    NessieSearchField(find, setFind, placeholder = session.tables("transfer.import.columns.find"))
    val total = model.drafts.size
    val shown = if (model.into == null) model.drafts.count { it.include } else model.mapping().length()
    NessieText(
        tableImportPlain(
            session.tablesCount(
                "transfer.import.columns.count", total,
                "formatted" to session.tableCount(total), "shown" to session.tableCount(shown),
            ),
        ),
        role = NessieTextRole.Label, color = NessieColorRole.InkMuted,
    )
}

/** The file columns the table has no column for, until each is chosen. */
@Composable
private fun TableImportUnmatched(session: PageSession, model: TableImportModel, into: TableDetail) {
    val defaults = tableImportTargets(model.drafts, into.liveColumns)
    val count = model.drafts.count {
        defaults[it.source] == TableImportTarget.Skip && model.targets[it.source] == TableImportTarget.Skip
    }
    if (count >= 1) {
        NessieNotice(
            tableImportPlain(
                session.tablesCount(
                    "transfer.import.into.unmatched", count,
                    "formatted" to session.tableCount(count), "name" to into.table.name,
                ),
            ),
            tone = NessieTone.Warning,
        )
    }
}

private fun tableImportSamples(session: PageSession, draft: TableImportDraft): String =
    if (draft.samples.isEmpty()) session.tables("transfer.import.columns.noSamples")
    else draft.samples.joinToString(" · ")

@Composable
private fun TableImportTargetField(
    session: PageSession, model: TableImportModel, draft: TableImportDraft, into: TableDetail,
) {
    val taken = model.targets.filterKeys { it != draft.source }.values
        .mapNotNull { (it as? TableImportTarget.Into)?.key }.toSet()
    val free = into.liveColumns.filter { it.key !in taken }
    val options = free.map { NessieOption<TableImportTarget>(TableImportTarget.Into(it.key), it.name) } + listOf(
        NessieOption<TableImportTarget>(TableImportTarget.Skip, session.tables("transfer.import.into.skip")),
        NessieOption<TableImportTarget>(TableImportTarget.New, session.tables("transfer.import.into.new")),
    )
    NessieFormField(draft.label, help = tableImportSamples(session, draft)) {
        NessieSelect(
            session.tables("transfer.import.into.target", "heading" to draft.label),
            model.targets[draft.source], { model.target(draft.source, it) }, options,
        )
    }
}

@Composable
private fun TableImportColumnFields(
    session: PageSession, model: TableImportModel, draft: TableImportDraft, problem: TableImportDraftProblem?,
) {
    val problemText = when (problem) {
        TableImportDraftProblem.NAME_MISSING -> session.tables("transfer.import.columns.nameMissing")
        TableImportDraftProblem.NAME_REPEATED -> session.tables("transfer.import.columns.nameRepeated")
        null -> null
    }
    NessieSwitchRow(
        session.tables("transfer.import.columns.include", "name" to draft.name.ifEmpty { draft.label }),
        draft.include, { model.change(draft.copy(include = it)) },
    )
    if (draft.include) {
        NessieFormField(
            session.tables("transfer.import.columns.name", "heading" to draft.label), error = problemText,
        ) {
            NessieTextField(
                draft.name, { model.change(draft.copy(name = it)) }, draft.label, hasError = problemText != null,
            )
        }
        NessieFormField(
            session.tables("transfer.import.columns.type", "name" to draft.name),
            help = tableImportReason(session, draft),
        ) {
            NessieSelect(
                session.tables("column.type"), draft.type, { model.change(draft.copy(type = it)) },
                draft.types.map { NessieOption(it, session.tablesWord("types.", it.wire + ".label")) },
            )
        }
    }
    NessieText(tableImportSamples(session, draft), role = NessieTextRole.Footnote, color = NessieColorRole.InkSubtle)
    NessieDivider()
}

/** Why the suggested type, when it is not plain text. */
private fun tableImportReason(session: PageSession, draft: TableImportDraft): String? {
    if (draft.type != draft.suggested || draft.reason == "text") return null
    return session.tablesWordCount(
        "transfer.import.reason.", draft.reason, draft.choices.size,
        "count" to session.tableCount(draft.choices.size),
    )
}
