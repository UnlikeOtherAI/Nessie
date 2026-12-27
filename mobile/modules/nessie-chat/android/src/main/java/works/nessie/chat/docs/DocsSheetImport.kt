package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

/** A spreadsheet that was made from a file: where it is, and what the file held that a spreadsheet here cannot. */
internal data class DocsSheetImported(val pageId: String, val address: String, val losses: List<String>) {
    companion object {
        /** Null when the answer names no page. */
        fun of(value: JSONObject, address: (String) -> String): DocsSheetImported? {
            val made = value.obj("page").id.ifEmpty { return null }
            return DocsSheetImported(made, address(made), value.rows("warnings").map { it.text("code") })
        }
    }
}

/** Builds a spreadsheet from a file. The answer names the page and what the file held that it cannot. */
internal suspend fun DocsApi.importSpreadsheet(
    session: PageSession, spaceId: String, parentId: String?, file: DocsPickedFile,
): JSONObject {
    var path = "/api/v1/knowledge/spaces/${segment(spaceId)}/spreadsheets/import"
    if (parentId != null) path += "?parentPageId=" + segment(parentId)
    return session.upload(file.uri.toString(), file.name, file.mime, path)
}

/** The server's names for what it leaves out of a file. */
private val docsSheetLosses = setOf(
    "charts", "images", "pivot_tables", "comments", "macros", "external_links", "form_controls", "slicers",
    "embedded_objects", "data_connections", "custom_xml", "tables", "autofilter", "data_validation", "hyperlinks",
    "sheet_protection", "outlines", "sparklines",
)

/**
 * Says what an import left out, once, and opens the spreadsheet when the server has read the whole file.
 * The same page lives in ios/Docs/DocsSheetImport.swift.
 */
@Composable
internal fun DocsSheetImportResult(
    session: PageSession, imported: DocsSheetImported?, close: () -> Unit, open: (String) -> Unit,
) {
    if (imported == null) return
    var isReady by remember(imported) { mutableStateOf(false) }
    // The page exists at once, and holds nothing until the file has been read.
    LaunchedEffect(imported) {
        val path = DocsSheetPath(imported.pageId).layout(null)
        while (!isReady && session.active()) {
            isReady = try {
                val layout = withContext(PageReadMode(forceNetwork = true)) { session.get(path) }
                DocsSheetLayout.of(layout).headSeq > 0
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                // It answers with a refusal until the file has been read.
                false
            }
            if (!isReady) delay(1_000)
        }
    }
    NessieSheet(
        session.sheets(if (isReady) "import.done" else "import.reading"), isPresented = true, onClose = close,
    ) {
        if (imported.losses.isEmpty()) {
            NessiePageMargin { NessieNotice(session.sheets("import.noLosses"), tone = NessieTone.Success) }
        } else {
            NessiePageMargin { NessieNotice(session.sheets("import.losses"), tone = NessieTone.Warning) }
            NessiePageMargin {
                for (loss in imported.losses) {
                    NessieText("• " + session.sheets("loss." + if (loss in docsSheetLosses) loss else "other"))
                }
            }
        }
        NessiePageMargin {
            NessieButton(session.sheets("import.open"), {
                close()
                open(imported.address)
            }, variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = !isReady, enabled = isReady)
        }
    }
}
