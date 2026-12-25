package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

// What the import sends (`import-mapping.ts` and `skipped-reason.ts` on the web): each file column
// the person kept, under the name and type they chose, as a new table's column or into a column of
// the table the rows are added to.

/** One file column as the review step shows it. */
internal data class TableImportDraft(
    val source: Int,
    val heading: String,
    /** What the file calls the column: its heading, or "Column 3" when it has none. */
    val label: String,
    val include: Boolean,
    val name: String,
    /** What the server suggested, and why. */
    val suggested: TableColumnType,
    val type: TableColumnType,
    val reason: String,
    val samples: List<String>,
    /** The proposal's key, kept while the name is unchanged. */
    val key: String,
    val proposedName: String,
    val unit: String,
    val scale: String,
    val choices: List<TableChoiceOption>,
) {
    /** Every type, except Choice when the file gave no list of choices. */
    val types: List<TableColumnType>
        get() = TableColumnType.entries.filter { it != TableColumnType.CHOICE || choices.isNotEmpty() }

    /** A new column: the type chosen, with the suggestion's options while the kind is kept. */
    fun definition(): JSONObject {
        val keeps = type.kind == suggested.kind
        val wire = TableColumnDraft(
            name = name,
            type = type,
            unit = if (keeps) unit else "",
            scale = if (keeps) scale else "",
            choices = choices.mapIndexed { index, choice -> TableChoiceDraft(index, choice.code, choice.label) },
        ).definition()
        wire.remove("required")
        wire.remove("unique")
        if (name.trim() == proposedName) wire.put("key", key)
        return wire
    }

    companion object {
        fun of(column: TableImportColumn, placeName: String?): TableImportDraft {
            val suggested = column.style.type
            return TableImportDraft(
                source = column.source,
                heading = column.heading,
                label = placeName ?: column.heading,
                include = true,
                name = placeName ?: column.name,
                suggested = suggested,
                type = suggested,
                reason = column.reason,
                samples = column.samples,
                key = column.key,
                proposedName = column.name,
                unit = column.style.unit.orEmpty(),
                scale = column.style.scale?.toString().orEmpty(),
                choices = column.style.choices,
            )
        }
    }
}

/** Why a draft cannot be sent as it is. */
internal enum class TableImportDraftProblem { NAME_MISSING, NAME_REPEATED }

private fun tableImportFolded(name: String): String = name.trim().lowercase(Locale.getDefault())

internal fun tableImportProblems(drafts: List<TableImportDraft>): Map<Int, TableImportDraftProblem> {
    val problems = mutableMapOf<Int, TableImportDraftProblem>()
    val seen = mutableSetOf<String>()
    drafts.filter { it.include }.forEach { draft ->
        val name = tableImportFolded(draft.name)
        if (name.isEmpty()) {
            problems[draft.source] = TableImportDraftProblem.NAME_MISSING
        } else if (!seen.add(name)) {
            problems[draft.source] = TableImportDraftProblem.NAME_REPEATED
        }
    }
    return problems
}

/** Where one file column goes when rows are added to a table that exists. */
internal sealed class TableImportTarget {
    data class Into(val key: String) : TableImportTarget()
    object Skip : TableImportTarget()
    object New : TableImportTarget()
}

/** The file column a table column of the same key or name takes; the rest is not imported until chosen. */
internal fun tableImportTargets(
    drafts: List<TableImportDraft>, columns: List<TableColumn>,
): Map<Int, TableImportTarget> {
    val taken = mutableSetOf<String>()
    return drafts.associate { draft ->
        val name = tableImportFolded(draft.name)
        val match = columns.firstOrNull {
            it.key !in taken && (it.key == draft.key || tableImportFolded(it.name) == name)
        }
        if (match != null) taken.add(match.key)
        draft.source to (match?.let { TableImportTarget.Into(it.key) } ?: TableImportTarget.Skip)
    }
}

private fun tableImportEntry(draft: TableImportDraft): JSONObject =
    JSONObject().put("source", draft.source).put("heading", draft.heading)

/** The mapping for a new table: every included column, in the file's order. */
internal fun tableImportNewMapping(drafts: List<TableImportDraft>): JSONArray =
    JSONArray(drafts.filter { it.include }.map { tableImportEntry(it).put("column", it.definition()) })

/** The mapping into a table that exists: matched columns by key, new ones as the file suggests them. */
internal fun tableImportIntoMapping(
    drafts: List<TableImportDraft>, targets: Map<Int, TableImportTarget>,
): JSONArray = JSONArray(
    drafts.mapNotNull { draft ->
        when (val target = targets[draft.source]) {
            is TableImportTarget.Into -> tableImportEntry(draft).put("into", target.key)
            TableImportTarget.New -> tableImportEntry(draft).put("column", draft.definition())
            TableImportTarget.Skip, null -> null
        }
    },
)

/** The files an import reads, by extension. */
internal fun tableImportableName(name: String): Boolean =
    name.substringAfterLast('.', "").lowercase(Locale.ROOT) in listOf("csv", "tsv", "xlsx")

/** The file name without its extension: a new table's name until the person changes it. */
internal fun tableImportTableName(fileName: String): String {
    val name = if (tableImportableName(fileName)) fileName.substringBeforeLast('.') else fileName
    return name.trim().take(200)
}

/** One CSV field: quoted when it holds a comma, a quote or a line break; a leading formula sign is defused. */
internal fun tableCSVField(value: String): String {
    val leads = value.isNotEmpty() && value[0] in "=+-@\t\r"
    val safe = if (leads) "'$value" else value
    if (safe.none { it in ",\"\r\n" }) return safe
    return "\"" + safe.replace("\"", "\"\"") + "\""
}

/** Refusal codes that say a value is of the wrong form for its column. */
internal val TABLE_IMPORT_WRONG_FORM: Set<String> = setOf(
    "invalid_value", "invalid_value_integer", "invalid_value_decimal", "invalid_value_boolean",
    "invalid_value_date", "invalid_value_instant", "invalid_value_email", "invalid_value_url",
    "invalid_value_phone", "kind_mismatch", "unknown_choice",
)
