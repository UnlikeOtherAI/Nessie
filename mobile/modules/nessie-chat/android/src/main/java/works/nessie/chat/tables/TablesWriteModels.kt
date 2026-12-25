package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

// Row writes, history, import and the type-change preview, as
// `packages/schemas/src/team-data` answers them.

/** The codes a refusal may carry (`TABLE_REFUSAL_CODES`). The interface maps each to its own
 * translated sentence and never shows a server `message`. */
internal enum class TableRefusalCode(val wire: String) {
    DATABASE_BEING_CREATED("database_being_created"), DATABASE_UNAVAILABLE("database_unavailable"),
    DATABASE_MOVING("database_moving"), BUSY("busy"), NOT_AVAILABLE("not_available"),
    INVALID_DOCUMENT("invalid_document"), UNKNOWN_FIELD("unknown_field"), UNKNOWN_TABLE("unknown_table"),
    OPERATOR_NOT_ALLOWED("operator_not_allowed"), KIND_MISMATCH("kind_mismatch"), TOO_MANY_NODES("too_many_nodes"),
    TOO_DEEP("too_deep"), TOO_MANY_ITEMS("too_many_items"), TOO_MANY_VALUES("too_many_values"),
    DOCUMENT_TOO_LARGE("document_too_large"), INVALID_CURSOR("invalid_cursor"), QUERY_TOO_SLOW("query_too_slow"),
    KEY_TAKEN("key_taken"), RESERVED_KEY("reserved_key"), INVALID_OPTIONS("invalid_options"),
    CHOICE_IN_USE("choice_in_use"), UNCONVERTIBLE_VALUES("unconvertible_values"),
    EMPTY_REQUIRED_CELLS("empty_required_cells"), REPEATED_VALUES("repeated_values"),
    REQUIRED_NEEDS_DEFAULT("required_needs_default"), WIDEN_NEEDS_PERSON("widen_needs_person"),
    UNKNOWN_COLUMN("unknown_column"), INVALID_VALUE("invalid_value"), UNKNOWN_CHOICE("unknown_choice"),
    REQUIRED_VALUE("required_value"), DUPLICATE_VALUE("duplicate_value"), UNKNOWN_ROW("unknown_row"),
    VERSION_CONFLICT("version_conflict"), COUNT_MISMATCH("count_mismatch"), UPSERT_NEEDS_UNIQUE("upsert_needs_unique"),
    LIMIT_TABLES("limit_tables"), LIMIT_COLUMNS("limit_columns"), LIMIT_ROWS("limit_rows"),
    LIMIT_BYTES("limit_bytes"), LIMIT_CELL_TEXT("limit_cell_text"), LIMIT_ROWS_PER_WRITE("limit_rows_per_write"),
    LIMIT_FILTER_ROWS("limit_filter_rows"), UNSUPPORTED_FILE("unsupported_file"), UNREADABLE_FILE("unreadable_file"),
    IMPORT_TOO_MANY_ROWS("import_too_many_rows");

    /** The database is still being made: the request is repeated by itself, nobody presses anything. */
    val isGettingReady: Boolean get() = this == DATABASE_BEING_CREATED

    /** Creation could not reach or make the database: the "couldn't create your table" screen. */
    val isUnavailable: Boolean get() = this == DATABASE_UNAVAILABLE || this == DATABASE_MOVING

    companion object {
        /** Null for a code this build has not heard of, which is no table refusal. */
        fun of(wire: String): TableRefusalCode? = entries.firstOrNull { it.wire == wire }
    }
}

/** A refusal as the API's one error envelope carries it (`tableRefusal`): the code beside the
 * message, its other parts (`count`, `examples`, `alternatives`, `rowIds`) in `details`. */
internal data class TableRefusalRead(
    /** One of `TABLE_REFUSAL_CODES`, or null for a failure that is not a table refusal. */
    val code: TableRefusalCode?,
    val status: Int?,
    val count: Int?,
    val examples: List<TableCell>?,
    val alternatives: List<String>?,
    val rowIds: List<String>?,
) {
    companion object {
        private val plain = TableRefusalRead(null, null, null, null, null, null)

        fun of(error: Throwable): TableRefusalRead {
            val failure = error as? PageFailure ?: return plain
            val status = failure.code.removePrefix("HTTP_").toIntOrNull()
            val code = TableRefusalCode.of((failure.detail?.opt("code") as? String).orEmpty())
                ?: return plain.copy(status = status)
            val details = failure.detail?.optJSONObject("details") ?: return plain.copy(code = code, status = status)
            return TableRefusalRead(
                code = code,
                status = status,
                count = if (details.has("count")) details.optInt("count") else null,
                examples = (details.opt("examples") as? JSONArray)?.cells(),
                alternatives = (details.opt("alternatives") as? JSONArray)?.stringsOrNull(),
                rowIds = (details.opt("rowIds") as? JSONArray)?.stringsOrNull(),
            )
        }
    }
}

/** The texts of a list the envelope carries; null where a member is not text. */
internal fun JSONArray.stringsOrNull(): List<String>? {
    val out = ArrayList<String>(length())
    for (index in 0 until length()) {
        val value = opt(index) as? String ?: return null
        out.add(value)
    }
    return out
}

/** One row's outcome of a write (`TableRowOutcomeSchema`). A refused row names the column and the
 * rule in `error`; a `version_conflict` also answers the row as it is now. */
internal data class TableRowOutcome(
    val id: String?,
    val isAccepted: Boolean,
    val version: Int?,
    val error: TableRefusal?,
    val current: TableRow?,
    val currentBy: TableActor?,
) {
    companion object {
        fun of(wire: JSONObject): TableRowOutcome {
            val status = when (wire.requiredString("status")) {
                "accepted" -> true
                "refused" -> false
                else -> throw TableShapeError("status")
            }
            return TableRowOutcome(
                id = wire.optionalString("id"),
                isAccepted = status,
                version = if (wire.isNull("version")) null else wire.requiredInt("version"),
                error = wire.optionalObject("error")?.let(TableRefusal::of),
                current = wire.optionalObject("current")?.let(TableRow::of),
                currentBy = wire.optionalObject("currentBy")?.let(TableActor::of),
            )
        }
    }
}

/** The answer to every write mode (`TableWriteRowsResultSchema`). */
internal data class TableWriteResult(
    val outcomes: List<TableRowOutcome>,
    val accepted: Int,
    val refused: Int,
    /** The table's live row count after the write. */
    val rowCount: Int,
    /** The history entry the write appended. */
    val seq: Long?,
) {
    companion object {
        fun of(wire: JSONObject) = TableWriteResult(
            outcomes = wire.requiredArray("outcomes").requiredObjects().map(TableRowOutcome::of),
            accepted = wire.requiredInt("accepted"),
            refused = wire.requiredInt("refused"),
            rowCount = wire.requiredInt("rowCount"),
            seq = if (wire.isNull("seq")) null else wire.requiredLong("seq"),
        )
    }
}

/** What one history entry records (`TABLE_CHANGE_KINDS`). */
internal enum class TableChangeKind(val wire: String) {
    TABLE_CREATE("table.create"), TABLE_UPDATE("table.update"), TABLE_DELETE("table.delete"),
    TABLE_RESTORE("table.restore"), COLUMN_ADD("column.add"), COLUMN_UPDATE("column.update"),
    COLUMN_REMOVE("column.remove"), COLUMN_RESTORE("column.restore"), ROWS_INSERT("rows.insert"),
    ROWS_UPDATE("rows.update"), ROWS_DELETE("rows.delete"), ROWS_RESTORE("rows.restore"), IMPORT("import");

    val isTable: Boolean get() = wire.startsWith("table.")
    val isColumn: Boolean get() = wire.startsWith("column.")

    companion object {
        fun of(wire: String) = entries.firstOrNull { it.wire == wire } ?: throw TableShapeError("kind")
    }
}

/** One changed cell, kept for a change of up to 20 rows (`TableCellChangeSchema`). */
internal data class TableCellChange(
    val rowId: String, val columnId: String, val before: TableCell, val after: TableCell,
) {
    companion object {
        fun of(wire: JSONObject) = TableCellChange(
            rowId = wire.requiredString("rowId"),
            columnId = wire.requiredString("columnId"),
            before = wire.cell("before"),
            after = wire.cell("after"),
        )
    }
}

/** The before and after of a field a table or column update changed; each any JSON the server sends. */
internal data class TableFieldChange(val before: Any?, val after: Any?) {
    companion object {
        fun of(wire: JSONObject) = TableFieldChange(before = wire.opt("before"), after = wire.opt("after"))
    }
}

/** What one history entry records: what a person reads in the history, and what a restore needs. */
internal data class TableChangeDetail(
    val cells: List<TableCellChange>?,
    /** The rows a call named (at most 500); a change by filter keeps `filter` instead. */
    val rowIds: List<String>?,
    val filter: TablePredicate?,
    val search: String?,
    val columnId: String?,
    val fields: Map<String, TableFieldChange>?,
    val importId: String?,
) {
    companion object {
        fun of(wire: JSONObject): TableChangeDetail {
            val fields = LinkedHashMap<String, TableFieldChange>()
            val raw = wire.optionalObject("fields")
            if (raw != null) raw.keys().forEach { key -> fields[key] = TableFieldChange.of(raw.requiredObject(key)) }
            return TableChangeDetail(
                cells = wire.optionalArray("cells")?.requiredObjects()?.map(TableCellChange::of),
                rowIds = wire.optionalArray("rowIds")?.stringsOrNull(),
                filter = wire.optionalObject("where")?.let(TablePredicate::of),
                search = wire.optionalString("search"),
                columnId = wire.optionalString("columnId"),
                fields = if (wire.has("fields")) fields else null,
                importId = wire.optionalString("importId"),
            )
        }
    }
}

/** One history entry (`TableHistoryEntrySchema`), newest first. */
internal data class TableHistoryEntry(
    val seq: Long,
    val happenedAt: String,
    val actor: TableActor,
    val runId: String?,
    val tableId: String,
    val kind: TableChangeKind,
    val rowCount: Int,
    val detail: TableChangeDetail,
    /** Deleted rows or a removed column that can still be restored from this entry. */
    val restorable: Boolean,
) {
    companion object {
        fun of(wire: JSONObject) = TableHistoryEntry(
            seq = wire.requiredLong("seq"),
            happenedAt = wire.requiredString("at"),
            actor = TableActor.of(wire.requiredObject("actor")),
            runId = wire.optionalString("runId"),
            tableId = wire.requiredString("tableId"),
            kind = TableChangeKind.of(wire.requiredString("kind")),
            rowCount = wire.requiredInt("rowCount"),
            detail = TableChangeDetail.of(wire.requiredObject("detail")),
            restorable = wire.requiredBoolean("restorable"),
        )
    }
}

/** `GET /api/v1/tables/:tableId/history`: newest first, by cursor. */
internal data class TableHistoryPage(val entries: List<TableHistoryEntry>, val cursor: String?) {
    companion object {
        fun of(wire: JSONObject) = TableHistoryPage(
            entries = wire.requiredArray("entries").requiredObjects().map(TableHistoryEntry::of),
            cursor = wire.optionalString("cursor"),
        )
    }
}

/** One proposed column of an import: a name, a key and a type, why that type, and three of its values. */
internal data class TableImportColumn(
    /** Its place in the file, from 0. */
    val source: Int,
    val heading: String,
    val name: String,
    val key: String,
    val kind: TableColumnKind,
    val style: TableColumnStyle,
    /** Why a type was suggested; a code the interface translates (`TABLE_IMPORT_TYPE_REASONS`). */
    val reason: String,
    val samples: List<String>,
) {
    companion object {
        fun of(wire: JSONObject): TableImportColumn {
            val kind = TableColumnKind.of(wire.requiredString("kind"))
            return TableImportColumn(
                source = wire.requiredInt("source"),
                heading = wire.requiredString("heading"),
                name = wire.requiredString("name"),
                key = wire.requiredString("key"),
                kind = kind,
                style = TableColumn.style(kind, wire.requiredObject("options")),
                samples = wire.requiredArray("samples").requiredStrings(),
                reason = wire.requiredString("reason"),
            )
        }
    }
}

/** `POST /api/v1/tables/imports/preview`: what the file holds and what the server proposes. */
internal data class TableImportProposal(
    val source: TableImportSource,
    /** A workbook's sheets in order; empty for a delimited file. */
    val sheets: List<String>,
    val sheet: String?,
    val columns: List<TableImportColumn>,
    /** Rows that hold anything: below the heading row, or every one when the first row is not the headings. */
    val rowCount: Int,
    val firstRowIsHeadings: Boolean,
) {
    companion object {
        fun of(wire: JSONObject) = TableImportProposal(
            source = TableImportSource.of(wire.requiredObject("source")),
            sheets = wire.requiredArray("sheets").requiredStrings(),
            sheet = wire.optionalString("sheet"),
            columns = wire.requiredArray("columns").requiredObjects().map(TableImportColumn::of),
            rowCount = wire.requiredInt("rowCount"),
            firstRowIsHeadings = wire.requiredBoolean("firstRowIsHeadings"),
        )
    }
}

/** What the source is, as the person sees it (`TableImportSourceSummarySchema`). */
internal data class TableImportSource(
    /** `attachment` or `page`. */
    val kind: String,
    val id: String,
    val name: String,
    /** `csv`, `tsv` or `xlsx`. */
    val format: String,
    val sheet: String?,
    val firstRowIsHeadings: Boolean?,
) {
    companion object {
        fun of(wire: JSONObject) = TableImportSource(
            kind = wire.requiredString("kind"),
            id = wire.requiredString("id"),
            name = wire.requiredString("name"),
            format = wire.requiredString("format"),
            sheet = wire.optionalString("sheet"),
            firstRowIsHeadings = if (wire.has("firstRowIsHeadings")) wire.requiredBoolean("firstRowIsHeadings")
            else null,
        )
    }
}

/** A row the import left out: its row in the file, the column, the value, and the rule it broke. */
internal data class TableImportSkippedRow(val row: Int, val column: String?, val value: String?, val reason: String) {
    companion object {
        fun of(wire: JSONObject) = TableImportSkippedRow(
            row = wire.requiredInt("row"),
            column = wire.optionalString("column"),
            value = wire.optionalString("value"),
            reason = wire.requiredString("reason"),
        )
    }
}

/** An import and its progress (`TableImportSchema`). */
internal data class TableImport(
    val id: String,
    /** `queued`, `running`, `done` or `failed`. */
    val state: String,
    val tableId: String,
    val source: TableImportSource,
    val rowsTotal: Int,
    val rowsDone: Int,
    val rowsSkipped: Int,
    /** The first 1,000 skipped rows; `rowsSkipped` counts them all. */
    val skipped: List<TableImportSkippedRow>,
    /** Why a failed import stopped. Rows it inserted before stay in the table. */
    val failure: TableRefusal?,
    val createdAt: String,
    val updatedAt: String,
) {
    val isRunning: Boolean get() = state == "queued" || state == "running"

    companion object {
        fun of(wire: JSONObject) = TableImport(
            id = wire.requiredString("id"),
            state = wire.requiredString("state"),
            tableId = wire.requiredString("tableId"),
            source = TableImportSource.of(wire.requiredObject("source")),
            rowsTotal = wire.requiredInt("rowsTotal"),
            rowsDone = wire.requiredInt("rowsDone"),
            rowsSkipped = wire.requiredInt("rowsSkipped"),
            skipped = wire.requiredArray("skipped").requiredObjects().map(TableImportSkippedRow::of),
            failure = wire.optionalObject("failure")?.let(TableRefusal::of),
            createdAt = wire.requiredString("createdAt"),
            updatedAt = wire.requiredString("updatedAt"),
        )
    }
}

/** A type change that would empty values, with up to 20 examples and the ids of up to 100 rows. */
internal data class TableTypeChangePreview(
    val columnId: String,
    val toKind: TableColumnKind,
    val rowsChecked: Int,
    val unconvertible: Int,
    val examples: List<TableCell>,
    val rowIds: List<String>,
) {
    companion object {
        fun of(wire: JSONObject) = TableTypeChangePreview(
            columnId = wire.requiredString("columnId"),
            toKind = TableColumnKind.of(wire.requiredString("toKind")),
            rowsChecked = wire.requiredInt("rowsChecked"),
            unconvertible = wire.requiredInt("unconvertible"),
            examples = wire.requiredArray("examples").cells(),
            rowIds = wire.requiredArray("rowIds").requiredStrings(),
        )
    }
}

/** `POST /api/v1/tables/:tableId/query-draft`: plain language in; a query document out, never run. */
internal sealed class TableQueryDraft {
    data class Drafted(val query: TableQueryDocument) : TableQueryDraft()

    /** The model said the columns cannot answer it; its sentence, in the person's language. */
    data class Cannot(val reason: String) : TableQueryDraft()

    /** An invalid answer: the person builds the query by hand. */
    object Unavailable : TableQueryDraft()

    companion object {
        fun of(wire: JSONObject): TableQueryDraft = when (wire.requiredString("state")) {
            "drafted" -> Drafted(TableQueryDocument.of(wire.requiredObject("query")))
            "cannot" -> Cannot(wire.requiredString("reason"))
            "unavailable" -> Unavailable
            else -> throw TableShapeError("state")
        }
    }
}
