package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import kotlinx.coroutines.CancellationException

// The words the tables screens show, from the `Tables` catalogue. Its keys are
// the admin's own: `tables.json` and `tablesGrid.json` as they are,
// `tablesQuery.json` under `query.`, and `tablesTransfer.json` under `transfer.`.

/** Localized text with `{{placeholder}}` substitution. */
internal fun PageSession.tables(key: String, vararg values: Pair<String, Any?>): String =
    copy.text("Tables", key, *values)

/** A word named by a code the server sends: `tablesWord("refusals.", code)`. */
internal fun PageSession.tablesWord(prefix: String, name: String, vararg values: Pair<String, Any?>): String =
    tables(prefix + name, *values)

/** A word named by a code, in the form its count takes. */
internal fun PageSession.tablesWordCount(
    prefix: String, name: String, count: Int, vararg values: Pair<String, Any?>,
): String = tablesCount(prefix + name, count, *values)

/** `key_one`, `key_few` or `key_other`, by the count and the reader's language, as i18next picks them on the web. */
internal fun PageSession.tablesCount(key: String, count: Int, vararg values: Pair<String, Any?>): String =
    tablesPlural(key, tablesPluralForm(count, copy.locale.language), *values)

/** One form of a plural key: the form asked for, else `other`, else the key without a suffix. */
internal fun PageSession.tablesPlural(key: String, form: String, vararg values: Pair<String, Any?>): String {
    val suffixed = tables(key + "_" + form, *values)
    if (suffixed != key + "_" + form) return suffixed
    val other = tables(key + "_other", *values)
    if (other != key + "_other") return other
    return tables(key, *values)
}

/** Czech has a form of its own for two to four; every other language here has one and other. */
internal fun tablesPluralForm(count: Int, language: String): String = when {
    count == 1 -> "one"
    language == "cs" && count in 2..4 -> "few"
    else -> "other"
}

/** Yes and No in the reader's language, as a Yes/No cell reads. */
internal class TableYesNo(val yes: String, val noWord: String)
internal val PageSession.tablesYesNo: TableYesNo get() = TableYesNo(tables("grid.yes"), tables("grid.no"))

/** The fields a query can name: the live columns in their order, then the five every row has. */
internal fun PageSession.tableQueryFields(detail: TableDetail): Map<String, TableQueryField> {
    val fields = LinkedHashMap<String, TableQueryField>()
    for (column in detail.liveColumns) {
        fields[column.key] =
            TableQueryField(key = column.key, name = column.name, style = column.style, reserved = false)
    }
    for (key in TABLE_RESERVED_KEYS) {
        fields[key] = TableQueryField(
            key = key, name = tablesWord("query.fields.", key), style = TableColumnStyle.reserved(key), reserved = true,
        )
    }
    return fields
}

/** The fields a person picks from: the live columns, in order. */
internal fun TableDetail.tablePickableFields(): List<TableQueryField> = liveColumns.map {
    TableQueryField(key = it.key, name = it.name, style = it.style, reserved = false)
}

/** A field's name; its key when the field is gone. */
internal fun tableFieldName(key: String, fields: Map<String, TableQueryField>): String = fields[key]?.name ?: key

/** A cell's text, as the list and the row page show it. */
internal fun PageSession.tableCell(style: TableColumnStyle, cell: TableCell): String {
    val words = tablesYesNo
    return tableFormatCell(style, cell, copy.locale, words.yes, words.noWord)
}

/** A count, "4,340", in the reader's own digits and separators. */
internal fun PageSession.tableCount(count: Int): String = TableFormats.count(count, copy.locale)

/** One translated sentence for a failed table request (`tableRefusalMessage`). A known code has its
 * own; a failure with no table code, the network or a sign-in that lapsed, says to try again.
 * `target` names the column a refused value was meant for, as `invalid_value_<target>` sentences do. */
internal fun PageSession.tablesRefusalMessage(refusal: TableRefusalRead, target: String? = null): String {
    val code = refusal.code ?: return tables("refusals.generic")
    val count = refusal.count ?: 0
    if (code == TableRefusalCode.INVALID_VALUE && target != null) {
        val keyed = tablesWord("refusals.", "invalid_value_$target")
        if (keyed != "refusals.invalid_value_$target") return keyed
    }
    return tablesCount(
        "refusals." + code.wire, count,
        "count" to count, "alternatives" to refusal.alternatives.orEmpty().joinToString(", "),
    )
}

/** The sentence for a refused value of a column, by its refusal code (`valueRefusalSentence`). */
internal fun PageSession.tablesValueRefusal(code: String, style: TableColumnStyle): String {
    val refusal = TableRefusalRead(code = TableRefusalCode.of(code), status = null, count = null, examples = null,
        alternatives = null, rowIds = null)
    return tablesRefusalMessage(refusal, target = style.type.refusalTarget)
}

/** The sentence for the rows the list could not load: a slow read with nothing narrowed is worth trying again. */
internal fun PageSession.tablesRowsFailure(refusal: TableRefusalRead, narrowed: Boolean): String =
    if (refusal.code == TableRefusalCode.QUERY_TOO_SLOW && !narrowed) tables("refusals.query_too_slow_unnarrowed")
    else tablesRefusalMessage(refusal)

/** Who did something, as a sentence names them: Nessie itself, or "Someone" when the name is gone. */
internal fun PageSession.tablesActorName(actor: TableActor?): String {
    if (actor?.kind == "system") return tables("actors.system")
    val name = actor?.name?.trim().orEmpty()
    return if (name.isEmpty()) tables("actors.someone") else name
}

/** The sentence a failure of a table request says, in the screen's own words. */
internal fun PageSession.tablesFailure(error: Exception): String =
    tablesRefusalMessage(TableRefusalRead.of(error))

/** Reads through the page's cache (`readPage`), and keeps the sentence a refusal says for the failure
 * state, which `Read` alone does not hold. */
@Composable
internal fun <T> tablesRead(
    session: PageSession, key: Any, version: Int, load: suspend () -> T,
): Pair<Read<T>, String?> {
    val problem = remember(key) { mutableStateOf<String?>(null) }
    val read = readPage(key, version) {
        problem.value = null
        try {
            load()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            problem.value = session.tablesFailure(error)
            throw error
        }
    }
    return read to problem.value
}
