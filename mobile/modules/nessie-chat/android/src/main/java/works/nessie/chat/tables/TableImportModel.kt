package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray
import org.json.JSONObject

/** A document an import can read: a spreadsheet, or a CSV or Excel file in Documents. */
internal data class TableImportDocument(val id: String, val title: String)

/** The place in an import an address names (`…/tables/import?into=&document=&upload=&sheet=&headings=&import=`),
 * read once on arrival. */
internal data class TableImportLink(
    val into: String?,
    val file: Pair<String, String>?,
    val sheet: String?,
    /** On unless the address says `headings=no`. */
    val headings: Boolean,
    val importId: String?,
) {
    companion object {
        fun of(uri: Uri): TableImportLink {
            fun read(name: String) = uri.getQueryParameter(name)?.ifEmpty { null }
            // An upload wins over a document, as on the web.
            val file = read("upload")?.let { "attachmentId" to it } ?: read("document")?.let { "pageId" to it }
            return TableImportLink(read("into"), file, read("sheet"), read("headings") != "no", read("import"))
        }
    }
}

/** The steps of an import: where the list is, check the columns, importing, done. */
internal sealed class TableImportStage {
    object Source : TableImportStage()
    data class PreviewFailed(val sentence: String) : TableImportStage()
    object Documents : TableImportStage()
    object Reading : TableImportStage()
    data class Sheets(val sheets: List<String>) : TableImportStage()
    data class Review(val proposal: TableImportProposal) : TableImportStage()
    data class Progress(val imported: TableImport) : TableImportStage()

    /** Keep the original address so Retry reads the same destination or import. */
    data class ReadFailed(val link: TableImportLink, val sentence: String) : TableImportStage()
}

internal class TableImportModel(private val session: PageSession) {
    var stage by mutableStateOf<TableImportStage>(TableImportStage.Source)
        private set
    var problem by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false)
    /** The import is waiting for the team's database to be made. */
    var gettingReady by mutableStateOf(false)
        private set
    var drafts by mutableStateOf<List<TableImportDraft>>(emptyList())
        private set
    var targets by mutableStateOf<Map<Int, TableImportTarget>>(emptyMap())
        private set
    var name by mutableStateOf("")
    var audience by mutableStateOf<TableAudience>(TableAudience.Team)
    var choices by mutableStateOf(TableAudienceChoices())
        private set
    var tried by mutableStateOf(false)
        private set

    var spaces by mutableStateOf<List<TableProjectChoice>>(emptyList())
        private set
    var spaceId by mutableStateOf("")
        private set
    var documents by mutableStateOf<List<TableImportDocument>>(emptyList())
        private set

    /** The table the rows go into; null makes a new one. */
    var into by mutableStateOf<TableDetail?>(null)
        private set
    private var file: Pair<String, String>? = null
    private var sheet: String? = null
    private var headings = true
    private var projectId: String? = null
    private var maxRows = TableLimits.SHIPPED.maxRows

    fun start(detail: TableDetail?, projectId: String?, maxRows: Long) {
        into = detail
        this.projectId = projectId
        this.maxRows = detail?.limits?.maxRows ?: maxRows
        stage = TableImportStage.Source
        problem = null
        file = null
        sheet = null
        headings = true
        tried = false
        drafts = emptyList()
    }

    /** Takes the import up where an address says: its table, its file and sheet, or one already started. */
    suspend fun resume(link: TableImportLink) {
        if (stage == TableImportStage.Reading) return
        problem = null
        try {
            link.importId?.let {
                stage = TableImportStage.Reading
                stage = TableImportStage.Progress(session.tableImportProgress(it))
                return
            }
            link.into?.let {
                stage = TableImportStage.Reading
                val detail = session.tableDetail(it)
                into = detail
                maxRows = detail.limits.maxRows
                stage = TableImportStage.Source
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            stage = TableImportStage.ReadFailed(link, session.tablesFailure(error))
            return
        }
        sheet = link.sheet
        headings = link.headings
        file = link.file ?: return
        preview()
    }

    /** The source as the wire names it. */
    private fun source(): JSONObject {
        val wire = JSONObject()
        file?.let { wire.put(it.first, it.second) }
        sheet?.let { wire.put("sheet", it) }
        if (!headings) wire.put("firstRowIsHeadings", false)
        return wire
    }

    // Where is the list?

    suspend fun upload(uri: String, fileName: String) {
        stage = TableImportStage.Source
        if (!tableImportableName(fileName)) {
            problem = session.tables("transfer.import.failure.unsupported")
            return
        }
        busy = true
        problem = null
        try {
            val uploaded = session.upload(uri, fileName, mime(fileName))
            file = "attachmentId" to uploaded.getString("id")
            sheet = null
            preview()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = session.tablesFailure(error)
        } finally {
            busy = false
            gettingReady = false
        }
    }

    private fun mime(fileName: String): String = when (fileName.substringAfterLast('.').lowercase()) {
        "csv" -> "text/csv"
        "tsv" -> "text/tab-separated-values"
        else -> "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    }

    suspend fun browse() {
        stage = TableImportStage.Documents
        problem = null
        try {
            spaces = session.projRows("/api/v1/knowledge/spaces?includePersonal=true")
                .map { TableProjectChoice(it.getString("id"), it.getString("name")) }
            if (spaceId.isEmpty()) spaceId = spaces.firstOrNull()?.id.orEmpty()
            readDocuments()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = session.tablesFailure(error)
        }
    }

    suspend fun chooseSpace(id: String) {
        spaceId = id
        readDocuments()
    }

    private suspend fun readDocuments() {
        documents = emptyList()
        val wanted = spaceId
        if (wanted.isEmpty()) return
        try {
            val pages = session.projRows("/api/v1/knowledge/spaces/" + segment(wanted) + "/page-summaries")
            if (wanted != spaceId) return
            documents = pages
                .filter { it.optString("kind") == "spreadsheet" || tableImportableName(it.optString("title")) }
                .map { TableImportDocument(it.getString("id"), it.optString("title")) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = session.tablesFailure(error)
        }
    }

    suspend fun pick(document: TableImportDocument) {
        file = "pageId" to document.id
        sheet = null
        preview()
    }

    // Reading

    suspend fun retryPreview() {
        if (stage !is TableImportStage.PreviewFailed || busy) return
        preview()
    }

    suspend fun pickSheet(name: String) {
        sheet = name
        preview()
    }

    suspend fun setFirstRowIsHeadings(first: Boolean) {
        if (busy || stage !is TableImportStage.Review || first == headings) return
        headings = first
        preview()
    }

    /** Reads the file: its columns, their suggested types and three values of each. Nothing is stored. */
    private suspend fun preview() {
        stage = TableImportStage.Reading
        problem = null
        try {
            val proposal = session.previewTableImport(source())
            if (proposal.sheets.size > 1 && sheet == null) {
                stage = TableImportStage.Sheets(proposal.sheets)
                return
            }
            drafts = proposal.columns.map { column ->
                val place = if (proposal.firstRowIsHeadings) null else session.tables(
                    "transfer.import.columns.placeName", "number" to session.tableCount(column.source + 1),
                )
                TableImportDraft.of(column, place)
            }
            val held = into
            if (held != null) {
                targets = tableImportTargets(drafts, held.liveColumns)
            } else {
                name = tableImportTableName(proposal.source.name)
                choices = session.tableAudienceChoices()
                audience = choices.initialAudience(projectId)
            }
            stage = TableImportStage.Review(proposal)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            val refusal = TableRefusalRead.of(error)
            if (refusal.code == null) {
                stage = TableImportStage.PreviewFailed(sentence(refusal))
            } else {
                stage = TableImportStage.Source
                problem = sentence(refusal)
            }
        }
    }

    /** What a failed import says, in the import's own words. */
    fun sentence(refusal: TableRefusalRead): String {
        val rows = refusal.count
        return when (refusal.code?.wire) {
            "unsupported_file" -> session.tables("transfer.import.failure.unsupported")
            "unreadable_file" -> session.tables("transfer.import.failure.unreadable")
            "import_too_many_rows" -> if (rows == null) session.tablesRefusalMessage(refusal) else session.tables(
                "transfer.import.failure.tooManyRows",
                "rows" to session.tableCount(rows), "limit" to session.tableCount(maxRows.toInt()),
            )
            else -> session.tablesRefusalMessage(refusal)
        }
    }

    // Checking the columns

    fun change(draft: TableImportDraft) {
        drafts = drafts.map { if (it.source == draft.source) draft else it }
    }

    fun includeEvery(include: Boolean) {
        drafts = drafts.map { it.copy(include = include) }
    }

    fun target(source: Int, target: TableImportTarget) {
        targets = targets + (source to target)
    }

    // Importing

    fun mapping(): JSONArray =
        if (into == null) tableImportNewMapping(drafts) else tableImportIntoMapping(drafts, targets)

    suspend fun begin() {
        if (busy || stage !is TableImportStage.Review) return
        tried = true
        val mapping = mapping()
        val body = JSONObject().put("source", source()).put("mapping", mapping)
        val held = into
        if (held != null) {
            body.put("intoTable", held.table.id)
        } else {
            val trimmed = name.trim()
            if (trimmed.isEmpty() || audience == TableAudience.Project("") ||
                tableImportProblems(drafts).isNotEmpty()
            ) return
            body.put("name", trimmed)
            body.put("projectId", (audience as? TableAudience.Project)?.id ?: JSONObject.NULL)
        }
        if (mapping.length() == 0) return
        busy = true
        problem = null
        try {
            stage = TableImportStage.Progress(session.startTableImport(body) { gettingReady = true })
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem = sentence(TableRefusalRead.of(error))
        } finally {
            busy = false
            gettingReady = false
        }
    }

    /** Reads the import until it ends. It carries on without this screen. */
    suspend fun follow() {
        while (true) {
            val held = (stage as? TableImportStage.Progress)?.imported ?: return
            if (!held.isRunning) return
            delay(1_500)
            try {
                val next = session.tableImportProgress(held.id)
                if (!session.active()) return
                problem = null
                stage = TableImportStage.Progress(next)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                // One missed read is tried again; the sentence stays until a read succeeds.
                problem = session.tablesFailure(error)
            }
        }
    }
}
