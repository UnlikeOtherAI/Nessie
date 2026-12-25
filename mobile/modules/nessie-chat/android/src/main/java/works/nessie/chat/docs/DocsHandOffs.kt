package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException

// The doorways from Documents into Tables and batch jobs: what a file may become, and where each opens.

private fun ending(name: String) = name.substringAfterLast('.', "").lowercase()

/** A CSV or Excel file the table import can read. */
internal fun docsImportable(name: String) = ending(name) in setOf("csv", "tsv", "xlsx")

/** The format a batch job reads this file as; null for one it cannot. */
internal fun docsBatchFormat(name: String) =
    ending(name).takeIf { it in setOf("csv", "tsv", "xlsx", "sqlite", "json", "jsonl") }

@Composable
internal fun rememberTablesEnabled(session: PageSession): Boolean {
    var enabled by remember(session.route.owner) { mutableStateOf(false) }
    LaunchedEffect(session.route.owner) {
        enabled = try {
            session.tablesEnabled()
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            Log.w("Docs", "whether Tables is on could not be read", error)
            false
        }
    }
    return enabled
}

internal fun tableImportAddress(page: DocsPage) = "${TablesAddress.TEAM_LIST}/import?document=${segment(page.id)}"

/** The tables list with its New table sheet open; a project's starts as that project's. */
internal fun newTableAddress(projectId: String) = TablesAddress.list(projectId.ifEmpty { null }) + "?create=1"

internal fun batchJobAddress(page: DocsPage, version: DocsVersion, format: String) =
    "/admin/automations/batch-jobs/new?sourcePageId=${segment(page.id)}" +
        "&sourceVersionId=${segment(version.id)}&format=$format"
