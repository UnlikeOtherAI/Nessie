package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val REVIEW_PAGE = 200

private class ImportPeople(val rows: List<JSONObject>, val blank: Int)

private fun JSONObject.details(): List<String> =
    optJSONArray("details")?.let { values -> (0 until values.length()).map { values.optString(it) } }.orEmpty()

/** The people a reading found, each with a tick; a row that cannot be added says why instead. */
@Composable
internal fun ContactImportReview(
    session: PageSession, actions: PageActions, path: String, batch: JSONObject, lists: List<JSONObject>,
    sourceName: String, remap: () -> Unit, lost: (String) -> Unit,
    confirm: (Set<Int>, ImportList, (ImportList) -> Unit) -> Unit,
) {
    val hash = batch.text("mappingHash")
    val read = readPage(session.route.owner to hash, actions.version) {
        val rows = mutableListOf<JSONObject>()
        var cursor = 0
        var blank = 0
        do {
            val page = try {
                session.get(clientsQuery("$path/people", "afterOrdinal" to cursor.toString()))
            } catch (error: PageFailure) {
                if (importContextLost(error)) lost(session.importFailure(error))
                throw error
            }
            rows += page.rows("people")
            blank = page.optInt("blank")
            val next = page.optInt("nextCursor")
            require(next == 0 || next > cursor)
            cursor = next
        } while (cursor > 0)
        ImportPeople(rows, blank)
    }
    var list by remember(batch.id) {
        mutableStateOf(ImportList(batch.text("listId").ifEmpty { session.clientsParam("list") }))
    }
    var query by remember(hash) { mutableStateOf("") }
    var problems by remember(hash) { mutableStateOf(false) }
    var drawn by remember(hash, query, problems) { mutableIntStateOf(REVIEW_PAGE) }
    ClientsRead(session, read, actions, session.contacts("import.errors.failed")) { found ->
        val people = found.rows
        val eligible = people.filter { it.isNull("issue") }.map { it.optInt("ordinal") }.toSet()
        var unticked by remember(hash) { mutableStateOf(emptySet<Int>()) }
        val selected = eligible - unticked
        NessieSectionHeader(session.contactsCount("add.review.title", people.size, "source" to sourceName))
        PageNote(session.contacts(if (list.id.isEmpty() && !list.isNew) "add.review.text" else "add.review.textList"))
        if (found.blank > 0) PageNote(session.contactsCount("add.review.blank", found.blank))
        val invalid = people.size - eligible.size
        if (invalid > 0) NessieSwitchRow(session.contactsCount("add.review.problems", invalid), problems,
            { problems = it }, detail = session.contacts("add.review.showThem"))
        ImportColumnsUsed(session, batch)
        PageButton(session.contacts("add.review.columnsChangeLabel"), actions.busy == null, onClick = remap)
        if (people.size >= 8) ClientsField(session.contacts("add.review.search"), query) { query = it }
        PageNote(session.contacts("add.review.ticked", "ticked" to selected.size, "total" to eligible.size))
        if (eligible.size > 1) {
            PageButton(session.contacts("add.review.tickAll"), actions.busy == null) { unticked = emptySet() }
            PageButton(session.contacts("add.review.untickAll"), actions.busy == null) { unticked = eligible }
        }
        val needle = query.trim()
        val matching = people.filter { row ->
            (!problems || !row.isNull("issue")) && (needle.isEmpty() ||
                (listOf(row.text("name")) + row.details()).any { it.contains(needle, ignoreCase = true) })
        }
        if (matching.isEmpty()) PageNote(session.contacts("add.review.noMatch"))
        matching.take(drawn).forEach { row ->
            val ordinal = row.optInt("ordinal")
            val label = row.text("name").ifEmpty { session.contacts("add.review.noName") }
            if (ordinal in eligible) NessieSwitchRow(label, ordinal in selected,
                { checked -> unticked = if (checked) unticked - ordinal else unticked + ordinal },
                detail = row.details().joinToString(" · ").ifEmpty { null })
            else {
                val issue = row.obj("issue")
                val field = batch.rows("properties").firstOrNull { it.text("key") == issue.text("propertyKey") }
                val reason = listOf(session.importCodeText(issue.text("code")), field?.text("label").orEmpty())
                    .filter { it.isNotEmpty() }.joinToString(" · ")
                NessieListRow(title = label, subtitle = (listOf(reason) + row.details()).joinToString(" · "),
                    subtitleLines = 4)
            }
        }
        if (matching.size > drawn) PageButton(
            session.contacts("add.review.showMore", "shown" to matching.size - drawn)) { drawn += REVIEW_PAGE * 2 }
        ImportListChooser(session, lists, list) { list = it }
        val listName = if (list.isNew) list.name.trim()
        else lists.firstOrNull { it.id == list.id }?.clientsLabel().orEmpty()
        val add = when {
            selected.isEmpty() -> session.contacts("add.review.addNone")
            listName.isNotEmpty() -> session.contacts("add.review.addToList", "shown" to selected.size,
                "list" to listName)
            else -> session.contactsCount("add.review.add", selected.size)
        }
        PageButton(add, selected.isNotEmpty() && list.ready && !list.takesName(lists) && actions.busy == null) {
            confirm(selected, list) { list = it }
        }
    }
}

/** Which fields come from the columns, and which columns are left behind. */
@Composable
private fun ImportColumnsUsed(session: PageSession, batch: JSONObject) {
    val fields = linkedMapOf<String, String>()
    val unused = mutableListOf<String>()
    batch.rows("mappings").sortedBy { it.optInt("column") }.forEach { mapping ->
        val destination = mapping.obj("destination")
        val key = destination.text("key")
        when (destination.text("kind")) {
            "ignore" -> {
                val index = mapping.optInt("column")
                val header = batch.rows("columns").firstOrNull { it.optInt("index") == index }?.text("header")
                unused += header?.trim().orEmpty()
                    .ifEmpty { session.contacts("import.unnamedColumn", "number" to index + 1) }
            }
            "new" -> fields[key] = destination.text("label")
            else -> fields[key] = batch.rows("properties").firstOrNull { it.text("key") == key }?.text("label") ?: key
        }
    }
    if (fields.isNotEmpty()) PageNote(session.contacts("add.review.columns",
        "fields" to fields.values.joinToString(", ")))
    if (unused.isNotEmpty()) PageNote(session.contacts("add.review.columnsUnused",
        "headers" to unused.joinToString(", ")))
}
