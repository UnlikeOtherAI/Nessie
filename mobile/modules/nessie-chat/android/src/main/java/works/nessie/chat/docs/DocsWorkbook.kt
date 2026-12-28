package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private const val DOCS_WORKBOOK_ROWS = 25

/** The selected worksheet can keep its link even when the target is unavailable. */
internal fun docsWorkbookHasProgress(state: String): Boolean = state == "ready" || state == "unavailable"

internal enum class DocsWorkbookProgressFailure(val key: String) {
    Changed("workbook.progressChanged"),
    Unlink("workbook.progressUnlinkError"),
    Link("workbook.progressSaveError");

    companion object {
        fun from(code: String?, unlinking: Boolean) = when {
            code == "HTTP_409" -> Changed
            unlinking -> Unlink
            else -> Link
        }
    }
}

/** The sheet and row page belong to one read, including a retry after a temporary failure. */
internal data class DocsWorkbookRange(val sheet: String = "", val firstRow: Int = 1) {
    fun retry(code: String?): DocsWorkbookRange =
        if (sheet.isNotEmpty() && (code == "HTTP_400" || code == "HTTP_413")) DocsWorkbookRange() else this

    fun jump(row: Int, total: Int): DocsWorkbookRange? {
        if (row !in 1..(if (total > 0) total else 1_048_576)) return null
        return copy(firstRow = (row - 1) / DOCS_WORKBOOK_ROWS * DOCS_WORKBOOK_ROWS + 1)
    }

    fun isEmpty(rowCount: Int, hasMore: Boolean) = firstRow == 1 && rowCount == 0 && !hasMore
}

/**
 * The rows of an uploaded workbook, read by the server, with the research progress linked to it. The uploaded
 * file is never changed.
 */
@Composable
internal fun DocsWorkbookSection(
    session: PageSession, page: DocsPage, version: DocsVersion, writable: Boolean,
    save: (String, String) -> Unit, changed: () -> Unit,
) {
    val actions = rememberActions()
    var range by remember(version.id) { mutableStateOf(DocsWorkbookRange()) }
    var jump by remember(version.id) { mutableStateOf("") }
    var linking by remember(version.id) { mutableStateOf(false) }
    val base = "/api/v1/knowledge/pages/${segment(page.id)}/versions/${segment(version.id)}"
    val draft = version.draftRevision.toString()
    val request = range
    val (sheet, firstRow) = request
    val key = "docs-workbook:${version.id}:$draft:$sheet:$firstRow"
    var retryRange by remember(key, actions.version) { mutableStateOf(request) }
    val read = readPage(key, actions.version) {
        try {
            session.get(
                docsQuery(
                    "$base/workbook", "draftRevision" to draft, "firstRow" to firstRow.toString(),
                    "limit" to DOCS_WORKBOOK_ROWS.toString(), "sheet" to sheet,
                ),
            )
        } catch (error: PageFailure) {
            retryRange = request.retry(error.code)
            throw error
        }
    }
    fun show(next: DocsWorkbookRange) {
        range = next
        jump = ""
    }
    NessiePageMargin {
        NessieNotice(session.docs("workbook.originalHelp"), title = session.docs("workbook.preview"))
    }
    val data = read.value
    if (data == null) {
        if (read.loading) {
            NessieSpinner()
        } else {
            NessieErrorState(
                session.docs("workbook.loadError"), layout = NessieStateLayout.Inline,
                onRetry = {
                    show(retryRange)
                    actions.refresh()
                },
            )
        }
        return
    }
    val sheets = data.rows("sheets")
    val names = sheets.map { it.text("name") }
    val current = data.text("sheet")
    if (names.size > 1) {
        NessieTabStrip(
            maxOf(0, names.indexOf(current)),
            { index ->
                if (names[index] != current) {
                    show(DocsWorkbookRange(sheet = names[index]))
                }
            },
            names.mapIndexed { index, name -> NessieTab(index, name) },
        )
    }

    val linked = data.obj("progress")
    val state = linked.text("state")
    if (state == "ready") {
        NessieSection {
            NessieListRow(
                session.docs("workbook.openProgress", "title" to linked.text("title")),
                leading = NessieRowLeading.Icon(NessieIconName.FileSpreadsheet, NessieTone.Info),
                accessory = NessieRowAccessory.Chevron,
                onClick = {
                    session.open(
                        "/knowledge-base/spaces/${segment(linked.text("spaceId"))}" +
                            "/items/${segment(linked.text("pageId"))}",
                    )
                },
            )
        }
        NessiePageMargin {
            NessieButton(
                session.docs("workbook.downloadProgress"),
                {
                    save(
                        docsQuery("$base/workbook-progress/download", "draftRevision" to draft, "sheet" to current),
                        page.title.removeSuffix(".xlsx").removeSuffix(".XLSX") + "-research-progress.xlsx",
                    )
                },
                icon = NessieIconName.Download, fullWidth = true,
            )
        }
        NessiePageMargin { NessieNotice(session.docs("workbook.progressCopyHelp")) }
    }
    if (state == "unavailable") {
        NessiePageMargin {
            NessieNotice(session.docs("workbook.progressUnavailable"), tone = NessieTone.Warning)
        }
    }
    if (writable) {
        NessiePageMargin {
            NessieButton(
                session.docs("workbook.linkProgress"), { linking = true }, icon = NessieIconName.Link,
                fullWidth = true,
            )
        }
    }
    if (docsWorkbookHasProgress(state)) {
        NessiePageMargin {
            NessieButton(
                session.docs("workbook.refreshProgress"), actions::refresh, variant = NessieButtonVariant.Plain,
                fullWidth = true,
            )
        }
    }
    NessieSheet(
        title = session.docs("workbook.linkProgress"), isPresented = linking, onClose = { linking = false },
        size = NessieSheetSize.Large,
    ) {
        DocsProgressLink(session, page, version, current, docsWorkbookHasProgress(state)) {
            linking = false
            actions.refresh()
            changed()
        }
    }

    val found = data.rows("rows")
    val empty = request.isEmpty(found.size, data.optBoolean("hasMore"))
    val total = sheets.firstOrNull { it.text("name") == current }?.optInt("rows", 0) ?: 0
    if (found.isEmpty()) {
        NessieEmptyState(
            session.docs(if (empty) "workbook.empty" else "workbook.emptyRange"),
            icon = NessieIconName.FileSpreadsheet,
        )
    }
    found.forEach { row -> DocsWorkbookRow(session, row) }
    NessiePager(
        (firstRow - 1) / DOCS_WORKBOOK_ROWS + 1,
        hasNext = data.optBoolean("hasMore"),
        onPrevious = { show(request.copy(firstRow = maxOf(1, firstRow - DOCS_WORKBOOK_ROWS))) },
        onNext = { show(request.copy(firstRow = firstRow + DOCS_WORKBOOK_ROWS)) },
        pageCount = if (total > 0) maxOf(1, (total + DOCS_WORKBOOK_ROWS - 1) / DOCS_WORKBOOK_ROWS) else null,
    )
    if (!empty) {
        NessiePageMargin {
            NessieFormField(session.docs("workbook.goToRow")) {
                NessieTextField(
                    jump, { jump = it.filter(Char::isDigit).take(7) }, firstRow.toString(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                )
            }
        }
        NessiePageMargin {
            NessieButton(session.docs("workbook.go"), {
                val row = jump.toIntOrNull()
                if (row != null) request.jump(row, total)?.let { show(it) }
            }, variant = NessieButtonVariant.Secondary, fullWidth = true)
        }
    }
}

/** One row of the workbook, with what research has added to it. */
@Composable
private fun DocsWorkbookRow(session: PageSession, row: JSONObject) {
    val handler = LocalUriHandler.current
    val actions = rememberActions()
    val cellsRead = row.optJSONArray("cells") ?: JSONArray()
    val values = (0 until cellsRead.length()).map { cellsRead.optString(it) }
    val number = session.docs("sheet.row", "row" to row.optInt("number").toString())
    val lead = values.firstOrNull().orEmpty()
    val cells = values.mapIndexedNotNull { column, value ->
        if (column == 0 || value.isEmpty()) {
            null
        } else {
            NessieDataCell(session.docs("sheet.column", "column" to NessieSheetCell.columnName(column + 1)), value)
        }
    }
    val progress = row.obj("progress")
    NessieDataRow(
        lead.ifEmpty { number }, subtitle = number.takeIf { lead.isNotEmpty() },
        status = progress.text("status").ifEmpty { null }, cells = cells,
    )
    listOf("CRM record URL" to "workbook.crm", "Research dossier URL" to "workbook.dossier").forEach {
        (field, label) ->
        val address = progress.obj("fields").text(field)
        if (address.isNotEmpty()) {
            NessiePageMargin {
                NessieButton(session.docs(label), {
                    // A path of this product opens here; a web address opens outside the app.
                    if (address.startsWith("/") && !address.startsWith("//")) {
                        session.open(address)
                    } else {
                        val parsed = Uri.parse(address)
                        if (parsed.scheme?.lowercase() in setOf("http", "https") && parsed.encodedUserInfo == null) {
                            actions.submit("link", session.docs("error.actionFailed")) { handler.openUri(address) }
                        }
                    }
                }, icon = NessieIconName.ArrowUpRight, variant = NessieButtonVariant.Plain)
            }
        }
    }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
}

/** Chooses the spreadsheet where agents record finished research, or lets go of the one linked. */
@Composable
private fun DocsProgressLink(
    session: PageSession, page: DocsPage, version: DocsVersion, sheet: String, linked: Boolean, saved: () -> Unit,
) {
    val actions = rememberActions()
    var chosen by remember { mutableStateOf<JSONObject?>(null) }
    var changed by remember { mutableStateOf(false) }
    val enabled = actions.busy == null && !changed
    fun link(progress: String?) {
        if (!enabled) return
        actions.submitRecovering(if (progress == null) "unlink" else "link", { error ->
            val failure = DocsWorkbookProgressFailure.from((error as? PageFailure)?.code, progress == null)
            changed = failure == DocsWorkbookProgressFailure.Changed
            session.docs(failure.key)
        }) {
            session.post(
                "/api/v1/knowledge/pages/${segment(page.id)}/workbook-progress",
                JSONObject()
                    .put("sourceVersionId", version.id)
                    .put("sourceDraftRevision", version.draftRevision)
                    .put("sheet", sheet)
                    .put("expectedRevision", page.value.optInt("revision"))
                    .put("progressPageId", progress ?: JSONObject.NULL),
            )
            saved()
        }
    }
    NessiePageMargin { NessieNotice(session.docs("workbook.progressHelp")) }
    NessiePageMargin { NessieNotice(session.docs("workbook.progressColumns")) }
    actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Warning) } }
    chosen?.let {
        NessieSection {
            NessieListRow(
                it.text("title"),
                leading = NessieRowLeading.Icon(NessieIconName.FileSpreadsheet, NessieTone.Accent),
                accessory = NessieRowAccessory.Check,
            )
        }
    }
    NessiePageMargin {
        NessieButton(
            session.docs("workbook.linkProgress"), { chosen?.let { link(it.id) } },
            variant = NessieButtonVariant.Primary,
            fullWidth = true, enabled = chosen != null && enabled, isLoading = actions.busy == "link",
        )
    }
    if (linked) {
        NessiePageMargin {
            NessieButton(
                session.docs("workbook.unlinkProgress"), { link(null) }, variant = NessieButtonVariant.Secondary,
                fullWidth = true, enabled = enabled, isLoading = actions.busy == "unlink",
            )
        }
    }
    NessieSection(title = session.docs("workbook.progressSpreadsheet")) {
        DocsTicketBrowser(session, enabled, only = "spreadsheet") {
            chosen = it
            actions.clearError()
        }
    }
}
