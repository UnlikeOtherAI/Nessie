package works.nessie.chat

import android.content.ClipData
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.*
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import works.nessie.ui.*
import java.io.File

/** A file of that name in the app's cache, in a folder of its own, to hand to the share sheet. */
internal fun tableShareFile(cache: File, name: String): File {
    val folder = File(cache, "table-export-" + System.currentTimeMillis())
    check(folder.isDirectory || folder.mkdirs())
    return File(folder, name.replace('/', '-'))
}

internal fun Context.shareTableFile(file: File, mime: String) {
    val uri = FileProvider.getUriForFile(this, "$packageName.FileSystemFileProvider", file)
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = mime
        putExtra(Intent.EXTRA_STREAM, uri)
        clipData = ClipData.newRawUri(file.name, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    openSystemChooser(intent, file.name)
}

internal fun tableExportMime(format: String): String =
    if (format == "csv") "text/csv" else "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

/** What an export sends. */
internal enum class TableExportWhat { CHOSEN, SHOWING, WHOLE }

/** Export: the rows picked or showing, or the whole table, as Excel or CSV, handed to the share sheet. */
internal class TableExportModel(private val session: PageSession) {
    var what by mutableStateOf(TableExportWhat.WHOLE)

    /** The rows a selection or an answer named; null from the menu. */
    var target by mutableStateOf<TableExportTarget?>(null)
        private set
    var view by mutableStateOf<TableExportView?>(null)
        private set
    private var chosen by mutableStateOf<TableQueryDocument?>(null)
    val selectionTooLarge get() = what == TableExportWhat.CHOSEN && chosen == null
    var format by mutableStateOf("xlsx")
    var busy by mutableStateOf(false)
        private set
    var problem by mutableStateOf<String?>(null)
        private set

    fun prepare(view: TableExportView, target: TableExportTarget?) {
        this.view = view
        this.target = target
        chosen = target?.document(view.tableKey, view.query)
        what = when {
            target != null -> TableExportWhat.CHOSEN
            view.parts.offersViewExport -> TableExportWhat.SHOWING
            else -> TableExportWhat.WHOLE
        }
        format = "xlsx"
        problem = null
    }

    /** Fetches the file; null when it could not be, with the reason in `problem`. */
    suspend fun run(detail: TableDetail, cache: File): File? {
        if (busy) return null
        val showing = view?.query ?: return null
        val query = when (what) {
            TableExportWhat.WHOLE -> null
            TableExportWhat.SHOWING -> showing
            TableExportWhat.CHOSEN -> chosen ?: return null
        }
        busy = true
        problem = null
        return try {
            session.exportTable(
                detail.table.id, format, query, cache,
                detail.table.name.replace('/', '-') + "." + format,
            )
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = session.tablesFailure(error)
            null
        } finally {
            busy = false
        }
    }
}

@Composable
internal fun TableExportForm(
    session: PageSession,
    export: TableExportModel,
    detail: TableDetail,
    /** Whether the current view changes the file. */
    offersViewExport: Boolean,
    /** How many rows, or groups while a summary shows. */
    total: Int?,
    summarised: Boolean,
) {
    val showingLabel = when {
        total == null -> session.tables("transfer.export.showing")
        summarised -> session.tablesCount("transfer.export.summary", total, "formatted" to session.tableCount(total))
        else -> session.tablesCount(
            "transfer.export.showingCount", total, "formatted" to session.tableCount(total),
        )
    }
    TableStack {
        if (export.selectionTooLarge) {
            NessieNotice(session.tables("transfer.export.selectionTooLarge"), tone = NessieTone.Danger)
        } else {
            export.problem?.let { NessieNotice(it, tone = NessieTone.Danger) }
        }
        val target = export.target
        if (offersViewExport || target != null) {
            NessieFormField(session.tables("transfer.export.what")) {
                if (target != null) {
                    NessieChoiceRow(
                        chosenLabel(session, target), export.what == TableExportWhat.CHOSEN,
                        { export.what = TableExportWhat.CHOSEN },
                    )
                }
                if (offersViewExport) {
                    NessieChoiceRow(
                        showingLabel, export.what == TableExportWhat.SHOWING,
                        { export.what = TableExportWhat.SHOWING },
                    )
                }
                NessieChoiceRow(
                    session.tables("transfer.export.whole"), export.what == TableExportWhat.WHOLE,
                    { export.what = TableExportWhat.WHOLE },
                )
            }
        } else {
            NessieText(
                session.tablesCount(
                    "transfer.export.wholeCount", detail.table.rowCount,
                    "formatted" to session.tableCount(detail.table.rowCount),
                ),
            )
        }
        NessieFormField(session.tables("transfer.export.as")) {
            NessieSegmentedControl(
                session.tables("transfer.export.as"), export.format, { export.format = it },
                listOf(
                    NessieOption("xlsx", session.tables("transfer.export.excel")),
                    NessieOption("csv", session.tables("transfer.export.csv")),
                ),
            )
        }
    }
}

/** "The ticked rows (3)", or "These rows (12)" for an answer's. */
private fun chosenLabel(session: PageSession, target: TableExportTarget): String {
    val count = target.count
    if (target is TableExportTarget.Answer) {
        return if (count == null) session.tables("transfer.export.these")
        else session.tablesCount("transfer.export.theseCount", count, "formatted" to session.tableCount(count))
    }
    return if (count == null) session.tables("transfer.export.ticked")
    else session.tablesCount("transfer.export.tickedCount", count, "formatted" to session.tableCount(count))
}
