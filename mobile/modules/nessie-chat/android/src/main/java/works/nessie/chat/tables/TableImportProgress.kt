package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import works.nessie.ui.*

/** How many skipped rows the sheet lists; the download has every one the server kept. */
private const val LISTED = 100

/** Importing, then done: the counts, the rows left out and why, and Open table. */
@Composable
internal fun TableImportProgress(
    session: PageSession, model: TableImportModel, imported: TableImport, open: (String) -> Unit,
) {
    /** The table the rows went into, read for its name and columns. */
    var table by remember(imported.tableId) { mutableStateOf<TableDetail?>(null) }
    var tableProblem by remember(imported.tableId) { mutableStateOf<String?>(null) }
    var attempt by remember(imported.tableId) { mutableIntStateOf(0) }
    LaunchedEffect(imported.id) { model.follow() }
    LaunchedEffect(imported.tableId, attempt) {
        tableProblem = null
        try {
            table = session.tableDetail(imported.tableId)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            tableProblem = session.tablesFailure(error)
        }
    }

    val inserted = maxOf(0, imported.rowsDone - imported.rowsSkipped)
    @Composable
    fun openButton() {
        NessieButton(
            session.tables("transfer.import.done.open"), onClick = { open(imported.tableId) },
            variant = NessieButtonVariant.Primary,
        )
    }

    TableStack {
        when {
            imported.isRunning -> {
                NessieText(session.tables("transfer.import.progress.title"), role = NessieTextRole.Heading)
                NessieProgressBar(
                    imported.rowsDone.toFloat() / maxOf(imported.rowsTotal, 1),
                    session.tables("transfer.import.progress.title"),
                )
                NessieText(
                    session.tablesCount(
                        "transfer.import.progress.rows", imported.rowsTotal,
                        "done" to session.tableCount(imported.rowsDone),
                        "formatted" to session.tableCount(imported.rowsTotal),
                    ),
                )
                NessieText(
                    session.tables("transfer.import.progress.leave"),
                    role = NessieTextRole.Label, color = NessieColorRole.InkMuted,
                )
            }
            imported.state == "failed" -> {
                NessieNotice(tableImportFailure(session, model, imported.failure), tone = NessieTone.Danger)
                if (inserted > 0) {
                    NessieText(
                        session.tablesCount(
                            "transfer.import.failure.partly", inserted, "formatted" to session.tableCount(inserted),
                        ),
                        role = NessieTextRole.Label, color = NessieColorRole.InkMuted,
                    )
                    openButton()
                }
            }
            else -> {
                NessieText(session.tables("transfer.import.done.title"), role = NessieTextRole.Heading)
                val failure = tableProblem
                val detail = table
                when {
                    failure != null -> NessieErrorState(
                        failure, layout = NessieStateLayout.Inline, onRetry = { attempt++ },
                    )
                    detail != null -> NessieText(
                        session.tablesCount(
                            "transfer.import.done.imported", inserted,
                            "formatted" to session.tableCount(inserted), "name" to detail.table.name,
                        ),
                    )
                    else -> NessieSpinner()
                }
                if (imported.rowsSkipped > 0) TableImportSkipped(session, model, imported, table)
                openButton()
            }
        }
    }
}

private fun tableImportFailure(session: PageSession, model: TableImportModel, failure: TableRefusal?): String {
    if (failure == null) return session.tables("refusals.generic")
    return model.sentence(
        TableRefusalRead(
            code = TableRefusalCode.of(failure.code), status = null, count = failure.count, examples = null,
            alternatives = failure.alternatives, rowIds = null,
        ),
    )
}

/** How many rows were left out, why, and all of them as a CSV file. */
@Composable
private fun TableImportSkipped(
    session: PageSession, model: TableImportModel, imported: TableImport, table: TableDetail?,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var showing by remember(imported.id) { mutableStateOf(false) }

    fun column(row: TableImportSkippedRow): TableColumn? = table?.liveColumns?.firstOrNull { it.key == row.column }
    fun columnName(row: TableImportSkippedRow): String = column(row)?.name ?: row.column.orEmpty()

    /** Why a row was left out, said from the column it was going into. */
    fun reason(row: TableImportSkippedRow): String {
        val generic = session.tablesRefusalMessage(
            TableRefusalRead(TableRefusalCode.of(row.reason), null, 0, null, null, null),
        )
        val held = column(row) ?: return generic
        if (row.reason == "limit_cell_text") {
            return session.tables("transfer.import.skipped.tooLong", "column" to held.name)
        }
        val type = held.style.type
        if (row.reason !in TABLE_IMPORT_WRONG_FORM || type == TableColumnType.TEXT ||
            type == TableColumnType.MULTILINE
        ) return generic
        return session.tablesWord("transfer.import.skipped.takes.", type.wire, "column" to held.name)
    }

    suspend fun download() {
        val head = listOf(
            session.tables("transfer.import.skipped.row"), session.tables("transfer.import.skipped.column"),
            session.tables("transfer.import.skipped.value"), session.tables("transfer.import.skipped.reason"),
        )
        val lines = listOf(head) + imported.skipped.map {
            listOf(it.row.toString(), columnName(it), it.value.orEmpty(), reason(it))
        }
        // A byte-order mark so Excel reads the file as UTF-8.
        val body = lines.joinToString("\r\n") { line -> line.joinToString(",", transform = ::tableCSVField) }
        val csv = "\uFEFF$body\r\n"
        val name = tableImportTableName(imported.source.name) + " " +
            session.tables("transfer.import.skipped.fileSuffix") + ".csv"
        try {
            val file = withContext(Dispatchers.IO) {
                tableShareFile(context.cacheDir, name).also { it.writeText(csv) }
            }
            if (session.active()) context.shareTableFile(file, "text/csv")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            model.problem = session.tablesFailure(error)
        }
    }

    NessieText(
        session.tablesCount(
            "transfer.import.done.skipped", imported.rowsSkipped,
            "formatted" to session.tableCount(imported.rowsSkipped),
        ),
    )
    NessieLink(session.tables("transfer.import.done.seeWhy"), onClick = { showing = !showing })
    NessieLink(
        session.tables("transfer.import.done.download"), onClick = { scope.launch { download() } },
        icon = NessieIconName.Download,
    )
    if (showing) {
        val shown = imported.skipped.take(LISTED)
        shown.forEach { row ->
            NessieDataRow(
                session.tables("transfer.import.skipped.row") + " " + session.tableCount(row.row),
                cells = listOf(
                    NessieDataCell(session.tables("transfer.import.skipped.column"), columnName(row)),
                    NessieDataCell(session.tables("transfer.import.skipped.value"), row.value.orEmpty()),
                    NessieDataCell(session.tables("transfer.import.skipped.reason"), reason(row)),
                ),
            )
        }
        if (imported.rowsSkipped > shown.size) {
            NessieText(
                session.tablesCount(
                    "transfer.import.skipped.first", shown.size, "formatted" to session.tableCount(shown.size),
                ),
                role = NessieTextRole.Footnote, color = NessieColorRole.InkSubtle,
            )
        }
    }
}
