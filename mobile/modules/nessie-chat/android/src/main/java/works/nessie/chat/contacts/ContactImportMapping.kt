package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer
import works.nessie.ui.*

private const val NEW_DETAIL = "+new"
private val propertyKeyShape = Regex("^[a-z][a-z0-9_]{1,62}$")

/** A field the CRM needs a column for: the person's name, or a required field with no default. */
private fun neededProperty(property: JSONObject) =
    property.optBoolean("isName") || (property.optBoolean("required") && !property.optBoolean("hasDefault"))

private fun fillable(property: JSONObject) =
    property.optBoolean("writable") && property.text("type") != "unsupported"

/** Every problem with a mapping in the words a person fixes it by; none means it can be saved. */
private fun PageSession.mappingProblems(
    properties: List<JSONObject>, chosen: List<String>, names: List<String>,
): List<String> {
    val problems = mutableListOf<String>()
    properties.filter { neededProperty(it) && it.text("key") !in chosen }.forEach {
        problems += if (it.optBoolean("isName")) contacts("import.mappingErrors.name")
        else contacts("import.mappingErrors.needed", "field" to it.text("label"))
    }
    // A name may be split over columns; every other field takes one.
    val joined = properties.filter { it.text("type") == "personal_name" && !it.optBoolean("multi") }
        .map { it.text("key") }.toSet()
    val seen = mutableSetOf<String>()
    val twice = mutableSetOf<String>()
    chosen.forEachIndexed { index, key ->
        if (key.isEmpty() || key in joined || (key == NEW_DETAIL && names[index].isBlank())) return@forEachIndexed
        val identity = if (key == NEW_DETAIL) newPropertyKey(names[index], index) else key
        if (!seen.add(identity) && twice.add(identity)) {
            val field = if (key == NEW_DETAIL) names[index].trim()
            else properties.firstOrNull { it.text("key") == key }?.text("label") ?: key
            problems += contacts("import.mappingErrors.twice", "field" to field)
        }
    }
    if (chosen.indices.any { chosen[it] == NEW_DETAIL && names[it].isBlank() }) {
        problems += contacts("import.mappingErrors.unnamed")
    }
    if (problems.isEmpty() && chosen.any { key ->
            key.isNotEmpty() && key != NEW_DETAIL && properties.none { it.text("key") == key && fillable(it) }
        }) problems += contacts("import.mappingErrors.invalid")
    return problems
}

/** A structural key for an explicit human label; it never infers what a column means. */
private fun newPropertyKey(label: String, column: Int): String {
    val slug = Normalizer.normalize(label.trim(), Normalizer.Form.NFKD).replace(Regex("\\p{M}"), "")
        .lowercase().replace(Regex("[^a-z0-9]+"), "_").trim('_')
    if (slug.firstOrNull()?.let { it in 'a'..'z' } == true) {
        return if (slug.length > 1) slug.take(63) else slug + "_field"
    }
    var hash = 2166136261u
    label.codePoints().forEach { hash = (hash xor it.toUInt()) * 16777619u }
    return "field_${column + 1}_${hash.toString(16)}".also { require(propertyKeyShape.matches(it)) }
}

/** What each column holds, with a value from it; Save waits until the columns can be read. */
@Composable
internal fun ContactImportMapping(
    session: PageSession, actions: PageActions, batch: JSONObject,
    preview: (String, Int) -> Unit, suggest: () -> Unit, back: (() -> Unit)?, save: (JSONArray) -> Unit,
) {
    val columns = batch.rows("columns")
    val properties = batch.rows("properties")
    val selection = batch.obj("selection")
    val sheets = batch.rows("sheets").map { it.text("name") }
    var sheet by remember(batch) { mutableStateOf(selection.text("sheet").ifEmpty { sheets.firstOrNull().orEmpty() }) }
    var header by remember(batch) { mutableStateOf(selection.optInt("headerRow", 1).toString()) }
    val existing = batch.rows("mappings").associate { it.optInt("column") to it.obj("destination") }
    val selected = remember(batch) { mutableStateMapOf<Int, String>() }
    val labels = remember(batch) { mutableStateMapOf<Int, String>() }
    fun chosen(index: Int): String = selected[index] ?: existing[index]?.let {
        if (it.text("kind") == "new") NEW_DETAIL else it.text("key")
    }.orEmpty()
    fun title(index: Int): String = labels[index] ?: existing[index]?.text("label").orEmpty()
    if (batch.obj("suggestion").text("state") == "manual_required") {
        val words = session.contacts("import.columnsFailed")
        PageNote(words.substringBefore("<again>").trim())
        PageButton(plainWords("<again>" + words.substringAfter("<again>")).trimEnd('.'), actions.busy == null,
            onClick = suggest)
    } else PageNote(session.contacts("import.columnsIntro"))
    if (sheets.size > 1 || selection.optInt("headerRow", 1) != 1) {
        ClientsPicker(session.contacts("import.sheet"), sheet, sheets.map { it to it }) { sheet = it }
        ClientsField(session.contacts("import.headerRow"), header) { header = it }
        PageNote(session.contacts("import.headerHelp"))
        PageButton(session.contacts("import.changeSheet"),
            (header.toIntOrNull() ?: 0) in 1..10000 && actions.busy == null) { preview(sheet, header.toInt()) }
    }
    val needed = session.contacts("import.needed")
    val taken = columns.map { chosen(it.optInt("index")) }.toSet()
    val options = listOf("" to session.contacts("import.leaveOut")) +
        properties.filter { fillable(it) || it.text("key") in taken }.map {
            it.text("key") to if (neededProperty(it)) it.clientsLabel() + " · " + needed else it.clientsLabel()
        } + (NEW_DETAIL to session.contacts("import.newDetail"))
    columns.forEach { column ->
        val index = column.optInt("index")
        val heading = column.text("header").trim()
            .ifEmpty { session.contacts("import.unnamedColumn", "number" to index + 1) }
        ClientsPicker(heading, chosen(index), options) { selected[index] = it }
        batch.rows("sample").asSequence().mapNotNull { row ->
            row.optJSONArray("values")?.takeIf { !it.isNull(index) }?.opt(index)?.toString()
        }.firstOrNull { it.isNotBlank() }?.let { PageNote(session.contacts("import.example") + ": " + it) }
        if (chosen(index) == NEW_DETAIL) ClientsField(session.contacts("import.newDetailName"), title(index)) {
            labels[index] = it.take(200)
        }
    }
    val indexes = columns.map { it.optInt("index") }
    val problems = session.mappingProblems(properties, indexes.map(::chosen), indexes.map(::title))
    problems.forEach { PageNote(it) }
    back?.let { PageButton(session.contacts("add.review.back"), actions.busy == null, onClick = it) }
    PageButton(session.contacts("add.continue"), actions.busy == null && columns.isNotEmpty() && problems.isEmpty()) {
        save(JSONArray(indexes.map { index ->
            val key = chosen(index)
            val destination = when (key) {
                "" -> clientsBody("kind" to "ignore")
                NEW_DETAIL -> {
                    val label = title(index).trim()
                    val previous = existing[index]
                    val id = previous?.takeIf { it.text("kind") == "new" && it.text("label") == label }
                        ?.text("key")?.ifEmpty { null } ?: newPropertyKey(label, index)
                    clientsBody("kind" to "new", "label" to label, "key" to id)
                }
                else -> clientsBody("kind" to "existing", "key" to key)
            }
            clientsBody("column" to index, "destination" to destination)
        }))
    }
}
