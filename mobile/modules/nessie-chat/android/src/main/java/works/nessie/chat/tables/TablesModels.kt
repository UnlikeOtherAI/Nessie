package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

// Tables, columns, views and rows as `/api/v1/tables` serves them, decoded by
// type from `packages/schemas/src/team-data`.

/** Who can see a table: the whole team (null), or one project, named for the viewer. */
internal data class TableProjectRef(val id: String, val name: String?) {
    companion object {
        fun of(wire: JSONObject) = TableProjectRef(id = wire.requiredString("id"), name = wire.optionalString("name"))
    }
}

/** A table as the list and the detail serve it (`TableListItemSchema`). */
internal data class TableItem(
    val id: String,
    val key: String,
    val name: String,
    val description: String,
    /** Null for the whole team's table. */
    val projectId: String?,
    val rowCount: Int,
    val updatedAt: String,
    val deletedAt: String?,
    val project: TableProjectRef?,
    val updatedBy: TableActor,
    val deletedBy: TableActor?,
) {
    companion object {
        /** Reads the `table` object of a detail, a bin entry or a column change's answer. */
        fun of(wire: JSONObject) = TableItem(
            id = wire.requiredString("id"),
            key = wire.requiredString("key"),
            name = wire.requiredString("name"),
            description = wire.requiredString("description"),
            projectId = wire.optionalString("projectId"),
            rowCount = wire.requiredInt("rowCount"),
            updatedAt = wire.requiredString("updatedAt"),
            deletedAt = wire.optionalString("deletedAt"),
            project = wire.optionalObject("project")?.let(TableProjectRef::of),
            updatedBy = TableActor.of(wire.requiredObject("updatedByDisplay")),
            deletedBy = wire.optionalObject("deletedByDisplay")?.let(TableActor::of),
        )
    }
}

internal fun JSONArray.tableItems(): List<TableItem> = requiredObjects().map(TableItem::of)

/** What a team's database is doing. Listing never creates one (`TeamDatabaseStateSchema`). */
internal enum class TableDatabase(val wire: String) {
    NONE("none"), CREATING("creating"), READY("ready"), FAILED("failed");

    companion object {
        fun of(wire: String) = entries.firstOrNull { it.wire == wire } ?: throw TableShapeError("database")
    }
}

/** Why creation failed; shown to organisation owners and admins only. */
internal enum class TableDatabaseFailure(val wire: String) {
    PERMISSION("permission"), SERVER_UNREACHABLE("server_unreachable"), CAPACITY("capacity"), UNKNOWN("unknown");

    companion object {
        fun of(wire: String) = entries.firstOrNull { it.wire == wire } ?: throw TableShapeError("failureCode")
    }
}

/** The configurable limits, served with every list and table (`TableLimitsSchema`). */
internal data class TableLimits(val maxTables: Int, val maxColumns: Int, val maxRows: Long, val maxBytes: Long) {
    companion object {
        /** The shipped defaults, until a list or a table has been read. */
        val SHIPPED = TableLimits(maxTables = 200, maxColumns = 300, maxRows = 250_000L, maxBytes = 2_147_483_648L)

        fun of(wire: JSONObject) = TableLimits(
            maxTables = wire.requiredInt("maxTables"),
            maxColumns = wire.requiredInt("maxColumns"),
            maxRows = wire.requiredLong("maxRows"),
            maxBytes = wire.requiredLong("maxBytes"),
        )
    }
}

/** `GET /api/v1/tables` (`TableListResponseSchema`). */
internal data class TableListResponse(
    val database: TableDatabase,
    val failureCode: TableDatabaseFailure?,
    val tables: List<TableItem>,
    val limits: TableLimits,
) {
    companion object {
        fun of(wire: JSONObject) = TableListResponse(
            database = TableDatabase.of(wire.requiredString("database")),
            failureCode = wire.optionalString("failureCode")?.let(TableDatabaseFailure::of),
            tables = wire.requiredArray("tables").tableItems(),
            limits = TableLimits.of(wire.requiredObject("limits")),
        )
    }
}

/** The kinds a column stores (`TABLE_COLUMN_KINDS`). A Choice column is stored as `enum`. */
internal enum class TableColumnKind(val wire: String) {
    TEXT("text"), INTEGER("integer"), DECIMAL("decimal"), BOOLEAN("boolean"), DATE("date"), INSTANT("instant"),
    CHOICE("enum");

    companion object {
        fun of(wire: String) = entries.firstOrNull { it.wire == wire } ?: throw TableShapeError("kind")
    }
}

/** The eleven types a person picks. Five are text by what it holds (`COLUMN_TYPES` on the web). */
internal enum class TableColumnType(val wire: String) {
    TEXT("text"), MULTILINE("multiline"), DECIMAL("decimal"), INTEGER("integer"), BOOLEAN("boolean"), DATE("date"),
    INSTANT("instant"), CHOICE("enum"), EMAIL("email"), URL("url"), PHONE("phone");

    val isNumber: Boolean get() = this == DECIMAL || this == INTEGER
    val isTime: Boolean get() = this == DATE || this == INSTANT

    /** The kind a type is stored as (`typeStorage` on the web). */
    val kind: TableColumnKind
        get() = when (this) {
            TEXT, MULTILINE, EMAIL, URL, PHONE -> TableColumnKind.TEXT
            DECIMAL -> TableColumnKind.DECIMAL
            INTEGER -> TableColumnKind.INTEGER
            BOOLEAN -> TableColumnKind.BOOLEAN
            DATE -> TableColumnKind.DATE
            INSTANT -> TableColumnKind.INSTANT
            CHOICE -> TableColumnKind.CHOICE
        }

    /** The value target the per-type refusal sentences name (`invalid_value_decimal` and the like). */
    val refusalTarget: String get() = if (this == TEXT || this == MULTILINE) "text" else wire

    companion object {
        fun of(wire: String) = entries.firstOrNull { it.wire == wire } ?: throw TableShapeError("type")
    }
}

/** A choice's code is made from its label when the choice is created and never changes. */
internal data class TableChoiceOption(val code: String, val label: String) {
    companion object {
        fun of(wire: JSONObject) =
            TableChoiceOption(code = wire.requiredString("code"), label = wire.requiredString("label"))
    }
}

/** What a cell's column is, for drawing and editing its values. */
internal data class TableColumnStyle(
    val type: TableColumnType,
    val unit: String?,
    val scale: Int?,
    val choices: List<TableChoiceOption>,
) {
    /** The kind the column's values are stored as. */
    val kind: TableColumnKind get() = type.kind

    companion object {
        /** The five fields every row have: `id` is text, the two times are instants, the rest is text. */
        fun reserved(key: String) = TableColumnStyle(
            type = if (key == "created_at" || key == "updated_at") TableColumnType.INSTANT else TableColumnType.TEXT,
            unit = null, scale = null, choices = emptyList(),
        )
    }
}

/** A live or removed column, as served (`TableColumnSchema`). `position` orders the columns. */
internal data class TableColumn(
    val id: String,
    val key: String,
    val name: String,
    val description: String,
    val isRequired: Boolean,
    val isUnique: Boolean,
    val position: Double,
    val removedAt: String?,
    val kind: TableColumnKind,
    val style: TableColumnStyle,
) {
    val isRemoved: Boolean get() = removedAt != null

    companion object {
        /** The options that suit one kind, read from the `options` an import proposes or a change sends. */
        fun style(kind: TableColumnKind, options: JSONObject): TableColumnStyle = when (kind) {
            TableColumnKind.TEXT -> TableColumnStyle(
                type = TableColumnType.of(options.requiredString("format")), unit = null, scale = null,
                choices = emptyList(),
            )
            TableColumnKind.INTEGER -> TableColumnStyle(
                type = TableColumnType.INTEGER, unit = options.optionalString("unit"), scale = null,
                choices = emptyList(),
            )
            TableColumnKind.DECIMAL -> TableColumnStyle(
                type = TableColumnType.DECIMAL, unit = options.optionalString("unit"),
                scale = if (options.has("scale")) options.requiredInt("scale") else null, choices = emptyList(),
            )
            TableColumnKind.CHOICE -> TableColumnStyle(
                type = TableColumnType.CHOICE, unit = null, scale = null,
                choices = options.requiredArray("choices").requiredObjects().map(TableChoiceOption::of),
            )
            TableColumnKind.BOOLEAN, TableColumnKind.DATE, TableColumnKind.INSTANT -> TableColumnStyle(
                type = TableColumnType.of(kind.wire), unit = null, scale = null, choices = emptyList(),
            )
        }

        fun of(wire: JSONObject): TableColumn {
            val kind = TableColumnKind.of(wire.requiredString("kind"))
            return TableColumn(
                id = wire.requiredString("id"),
                key = wire.requiredString("key"),
                name = wire.requiredString("name"),
                description = wire.requiredString("description"),
                isRequired = wire.requiredBoolean("required"),
                isUnique = wire.requiredBoolean("unique"),
                position = wire.requiredDouble("position"),
                removedAt = wire.optionalString("removedAt"),
                kind = kind,
                style = style(kind, wire.requiredObject("options")),
            )
        }
    }
}

/** What the viewer may do with this table. Reading and editing are one permission (`TableAccessSchema`). */
internal data class TableAccess(val canEdit: Boolean, val canWidenToTeam: Boolean) {
    companion object {
        fun of(wire: JSONObject) = TableAccess(
            canEdit = wire.requiredBoolean("canEdit"), canWidenToTeam = wire.requiredBoolean("canWidenToTeam"),
        )
    }
}

/** How a view lays the grid out (`TableViewLayoutSchema`): hidden columns, widths, the footer's summaries. */
internal data class TableViewLayout(
    val hiddenColumns: List<String>,
    val widths: Map<String, Double>,
    /** The footer's summary of a column, by key: `none`, `filled`, `empty`, `unique`, `sum`, `avg`, `min`, `max`. */
    val footer: Map<String, String>,
) {
    companion object {
        val PLAIN = TableViewLayout(hiddenColumns = emptyList(), widths = emptyMap(), footer = emptyMap())

        fun of(wire: JSONObject): TableViewLayout {
            val widths = LinkedHashMap<String, Double>()
            val rawWidths = wire.requiredObject("widths")
            rawWidths.keys().forEach { key -> widths[key] = rawWidths.requiredDouble(key) }
            val footer = LinkedHashMap<String, String>()
            val rawFooter = wire.requiredObject("footer")
            rawFooter.keys().forEach { key -> footer[key] = rawFooter.requiredString(key) }
            return TableViewLayout(
                hiddenColumns = wire.requiredArray("hiddenColumns").requiredStrings(),
                widths = widths, footer = footer,
            )
        }
    }
}

/** A part of a saved view that named a column or table since removed (`TableViewDroppedPartSchema`). */
internal data class TableViewDropped(val path: String, val ref: String) {
    companion object {
        fun of(wire: JSONObject) =
            TableViewDropped(path = wire.requiredString("path"), ref = wire.requiredString("ref"))
    }
}

/** A saved view: a named query on one table, served with columns by key (`TableViewSchema`). */
internal data class TableView(
    val id: String,
    val tableId: String,
    val name: String,
    val query: TableQueryDocument,
    val layout: TableViewLayout,
    val position: Double,
    val createdAt: String,
    val createdBy: String,
    val updatedAt: String,
    val updatedBy: String,
    /** Every route that serves a view sends it, empty when nothing was dropped; an older server sends none. */
    val dropped: List<TableViewDropped>,
) {
    companion object {
        fun of(wire: JSONObject) = TableView(
            id = wire.requiredString("id"),
            tableId = wire.requiredString("tableId"),
            name = wire.requiredString("name"),
            query = TableQueryDocument.of(wire.requiredObject("query")),
            layout = wire.optionalObject("layout")?.let(TableViewLayout::of) ?: TableViewLayout.PLAIN,
            position = wire.requiredDouble("position"),
            createdAt = wire.requiredString("createdAt"),
            createdBy = wire.requiredString("createdBy"),
            updatedAt = wire.requiredString("updatedAt"),
            updatedBy = wire.requiredString("updatedBy"),
            dropped = if (wire.has("dropped")) {
                wire.requiredArray("dropped").requiredObjects().map(TableViewDropped::of)
            } else emptyList(),
        )
    }
}

/** `GET /api/v1/tables/:tableId`: the table, its columns, its views, the viewer's access, the limits. */
internal data class TableDetail(
    val table: TableItem,
    val columns: List<TableColumn>,
    val views: List<TableView>,
    val access: TableAccess,
    val limits: TableLimits,
) {
    /** The live columns in their order (`liveColumns` on the web). */
    val liveColumns: List<TableColumn> get() = columns.filter { !it.isRemoved }.sortedBy { it.position }

    /** The views in their order. */
    val orderedViews: List<TableView> get() = views.sortedBy { it.position }

    /** The table holds as many rows as it may (`isTableFull` on the web). */
    val isFull: Boolean get() = table.rowCount.toLong() >= limits.maxRows

    companion object {
        fun of(wire: JSONObject) = TableDetail(
            table = TableItem.of(wire.requiredObject("table")),
            columns = wire.requiredArray("columns").requiredObjects().map(TableColumn::of),
            views = wire.requiredArray("views").requiredObjects().map(TableView::of),
            access = TableAccess.of(wire.requiredObject("access")),
            limits = TableLimits.of(wire.requiredObject("limits")),
        )
    }
}

/** A row as served: its id, its version (for `ifVersion`) and the values a query selected, by key. */
internal data class TableRow(val id: String, val version: Int, val values: Map<String, TableCell>) {
    companion object {
        fun of(wire: JSONObject): TableRow {
            val raw = wire.requiredObject("values")
            val values = LinkedHashMap<String, TableCell>()
            raw.keys().forEach { key -> values[key] = TableCell.of(raw.get(key)) }
            return TableRow(id = wire.requiredString("id"), version = wire.requiredInt("version"), values = values)
        }
    }
}

/** One output column of a result (`TableResultColumnSchema`). */
internal data class TableResultColumn(
    val key: String,
    val name: String,
    val kind: TableColumnKind,
    val source: String,
    val columnId: String?,
) {
    companion object {
        fun of(wire: JSONObject) = TableResultColumn(
            key = wire.requiredString("key"),
            name = wire.requiredString("name"),
            kind = TableColumnKind.of(wire.requiredString("kind")),
            source = wire.requiredString("source"),
            columnId = wire.optionalString("columnId"),
        )
    }
}

/** A records page or an aggregate (`TableQueryResultSchema`). */
internal sealed class TableQueryResult {
    /** `total` rows matched; `cursor` when more remain. */
    data class Records(
        val rows: List<TableRow>, override val total: Int, val cursor: String?,
        override val columns: List<TableResultColumn>,
    ) : TableQueryResult()

    /** One record per group, by dimension and metric id. */
    data class Aggregate(
        val groups: List<Map<String, TableCell>>, override val total: Int, val truncated: Boolean,
        override val columns: List<TableResultColumn>,
    ) : TableQueryResult()

    abstract val total: Int
    abstract val columns: List<TableResultColumn>

    companion object {
        fun of(wire: JSONObject): TableQueryResult {
            val columns = wire.requiredArray("columns").requiredObjects().map(TableResultColumn::of)
            return when (wire.requiredString("mode")) {
                "records" -> Records(
                    rows = wire.requiredArray("rows").requiredObjects().map(TableRow::of),
                    total = wire.requiredInt("total"), cursor = wire.optionalString("cursor"), columns = columns,
                )
                "aggregate" -> Aggregate(
                    groups = wire.requiredArray("groups").requiredObjects().map(::group),
                    total = wire.requiredInt("total"), truncated = wire.requiredBoolean("truncated"), columns = columns,
                )
                else -> throw TableShapeError("mode")
            }
        }

        private fun group(wire: JSONObject): Map<String, TableCell> {
            val values = LinkedHashMap<String, TableCell>()
            wire.keys().forEach { key -> values[key] = TableCell.of(wire.get(key)) }
            return values
        }
    }
}

/** `GET /api/v1/tables/bin`: deleted tables, and per live table its removed columns and deleted rows. */
internal data class TableBin(val deletedTables: List<TableItem>, val tables: List<Entry>) {
    /** A live table with what was removed from it. */
    data class Entry(val table: TableItem, val removedColumns: List<TableColumn>, val deletedRowCount: Int)

    companion object {
        fun of(wire: JSONObject) = TableBin(
            deletedTables = wire.requiredArray("deletedTables").tableItems(),
            tables = wire.requiredArray("tables").requiredObjects().map { entry ->
                Entry(
                    table = TableItem.of(entry.requiredObject("table")),
                    removedColumns = entry.requiredArray("removedColumns").requiredObjects().map(TableColumn::of),
                    deletedRowCount = entry.requiredInt("deletedRowCount"),
                )
            },
        )
    }
}
