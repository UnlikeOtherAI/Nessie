package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

private const val XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

/**
 * The web's export dialog: the whole workbook as xlsx, or one sheet as CSV. [active] is the sheet on screen,
 * whose filter is what the xlsx warning is about. The download runs on the screen's [actions], which outlive
 * this sheet.
 */
@Composable
internal fun DocsSheetExport(
    session: PageSession, page: DocsPage, tabs: List<DocsSheetTab>, active: Int, shown: Boolean,
    actions: PageActions, close: () -> Unit,
) {
    if (!shown) return
    val context = LocalContext.current
    val path = DocsSheetPath(page.id)
    var format by remember { mutableStateOf("xlsx") }
    var sheet by remember { mutableIntStateOf(0) }
    // Not knowing only costs the warning; the download itself does not depend on it.
    val filtered = readPage("docs-sheet-filter:${page.id}:$active", 0) {
        session.get(path.filter(active)).optJSONObject("filter") != null
    }.value == true
    val download = NessieSheetAction(session.docs("action.download")) {
        val query = if (format == "csv") arrayOf("format" to format, "sheet" to sheet.toString())
            else arrayOf("format" to format)
        val name = DocsDownload.cleanName(page.title) + ".$format"
        val mime = if (format == "csv") "text/csv" else XLSX_MIME
        close()
        actions.submitRecovering("export", { it.refusal(session.docs("download.failed")) }) {
            val address = docsQuery(path.base + "export", *query)
            val stored = session.download(address, name, DocsDownload.MAXIMUM_BYTES)
            context.shareDocsFile(session, pageCacheFile(stored, context.cacheDir), mime)
        }
    }
    NessieSheet(session.docs("sheet.export"), true, close, confirm = download) {
        NessiePageMargin {
            NessieFormField(session.docs("sheet.exportFormat")) {
                NessieSelect(
                    session.docs("sheet.exportFormat"), format, { format = it },
                    listOf(
                        NessieOption("xlsx", session.docs("sheet.exportExcel")),
                        NessieOption("csv", session.docs("sheet.exportCsv")),
                    ),
                )
            }
        }
        if (format == "csv") {
            NessiePageMargin {
                NessieFormField(session.docs("sheet.exportSheet")) {
                    NessieSelect(
                        session.docs("sheet.exportSheet"), sheet, { sheet = it },
                        tabs.filter { !it.hidden }.map { NessieOption(it.index, it.name) },
                    )
                }
            }
        }
        if (format == "xlsx" && filtered) {
            NessiePageMargin { NessieNotice(session.docs("sheet.exportFiltered"), tone = NessieTone.Warning) }
        }
    }
}

/** The web's "Save version": a named version of the workbook as it is now. */
@Composable
internal fun DocsSheetVersion(
    session: PageSession, page: DocsPage, shown: Boolean, actions: PageActions, close: () -> Unit,
    changed: () -> Unit,
) {
    if (!shown) return
    var comment by remember { mutableStateOf("") }
    val save = NessieSheetAction(session.docs("sheet.saveVersion")) {
        val words = comment.trim().ifEmpty { "named version" }
        close()
        actions.submitRecovering("version", { it.refusal(session.docs("error.actionFailed")) }) {
            session.post(DocsSheetPath(page.id).base + "versions", JSONObject().put("changeComment", words))
            changed()
        }
    }
    NessieSheet(session.docs("sheet.saveVersion"), true, close, confirm = save) {
        NessiePageMargin {
            NessieFormField(session.docs("field.changeComment"), help = session.docs("sheet.versionHelp")) {
                NessieTextField(comment, { comment = it }, session.docs("sheet.versionExample"))
            }
        }
    }
}
