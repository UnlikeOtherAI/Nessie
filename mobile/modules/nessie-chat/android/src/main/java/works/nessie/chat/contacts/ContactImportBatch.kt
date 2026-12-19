package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.text.Normalizer
import works.nessie.ui.*

private val completedImportStates = setOf("completed", "expired", "cancelled")

@Composable
internal fun ContactImportBatch(
    session: PageSession, actions: PageActions, id: String, lists: List<JSONObject>, authority: JSONObject,
) {
    val path = "$CLIENTS_API/customer-imports/" + segment(id)
    val read = readPage(session.route.owner to path, actions.version) {
        session.get(path).also { require(it.text("teamId") == session.route.team && it.id == id) }
    }
    var updated by remember(id) { mutableStateOf<JSONObject?>(null) }
    var mapping by remember(id) { mutableStateOf(false) }
    var pause by remember(id) { mutableStateOf(false) }
    var discard by remember(id) { mutableStateOf(false) }
    ClientsRead(session, read, actions, session.contacts("contacts.loadFailed")) { original ->
        val batch = updated ?: original
        val state = batch.text("state")
        val terminal = state in completedImportStates
        val counts = batch.obj("counts")
        val hash = batch.text("mappingHash")
        suspend fun update(suffix: String, body: JSONObject = JSONObject(), method: String = "POST"): JSONObject {
            val latest = session.clientsWrite(path + suffix, method, body)
            require(latest.id == id && latest.text("teamId") == session.route.team)
            updated = latest
            return latest
        }
        fun run(action: String, block: suspend () -> Unit) =
            actions.submit(action, session.contacts("contacts.loadFailed"), block)
        suspend fun execute(start: JSONObject) {
            pause = false
            var current = start
            while (!pause && current.text("state") in listOf("ready", "importing") &&
                current.obj("counts").optInt("pending") > 0) {
                current = update("/execute-next-page", clientsBody("mappingHash" to current.text("mappingHash")))
            }
        }
        val source = batch.obj("source")
        PageNote(source.text("filename").ifEmpty { source.clientsLabel() })
        batch.obj("notice").text("message").takeIf { it.isNotEmpty() }?.let { PageNote(it) }
        when {
            terminal -> {
                PageNote(session.contacts("add.done.title", "shown" to counts.optInt("imported")))
                if (listOf("invalid", "failed", "uncertain", "skipped").any { counts.optInt(it) > 0 }) {
                    PageButton(session.contacts("import.downloadIssues"), actions.busy == null) {
                        run("issues") { session.download("$path/issues.csv", "issues.csv") }
                    }
                }
                batch.rows("rows").forEach { row ->
                    row.text("reason").takeIf { it.isNotEmpty() }?.let { PageNote(it) }
                    if (row.optBoolean("retryEligible")) PageButton(session.contacts("import.retryRow"), actions.busy == null) {
                        run("retry-row") {
                            update("/retry-row", clientsBody("mappingHash" to hash, "ordinal" to row.optInt("ordinal")))
                        }
                    }
                    session.contactRecordPath(row.obj("recordKey"), authority)?.let { destination ->
                        ClientsLink(session.contacts("import.openRecord")) { session.open(destination) }
                    }
                }
                val cursor = batch.optInt("nextRowCursor")
                if (cursor > 0) PageButton(session.contacts("profiles.showMore"), actions.busy == null) {
                    run("receipt-page") {
                        val more = session.get(clientsQuery(path, "afterOrdinal" to cursor.toString()))
                        require(more.id == id && more.text("teamId") == session.route.team)
                        updated = more.put("rows", JSONArray(batch.rows("rows") + more.rows("rows")))
                    }
                }
            }
            state in listOf("reading", "source") -> {
                PageButton(session.contacts("import.retry"), actions.busy == null) {
                    run("prepare") {
                        var latest = batch
                        while (latest.text("state") == "reading") latest = update("/read")
                        if (latest.text("state") == "source") update("/prepare")
                    }
                }
            }
            state in listOf("ready", "importing", "blocked", "approval_required", "input_required", "denied") -> {
                if (state !in listOf("ready", "importing")) PageNote(session.contacts("import.states.$state"))
                PageNote(session.contacts("add.adding.progress", "added" to (counts.optInt("total") -
                    counts.optInt("pending")), "total" to counts.optInt("total")))
                if (actions.busy == "execute-import" || actions.busy == "confirm-import") {
                    PageButton(session.contacts("import.pause")) { pause = true }
                } else if (state in listOf("ready", "importing", "blocked")) {
                    PageButton(session.contacts("import.resume"), actions.busy == null) {
                        run("execute-import") { execute(batch) }
                    }
                }
            }
            mapping || hash.isEmpty() -> ContactImportMapping(session, actions, batch,
                preview = { sheet, header -> run("preview") { update("/preview",
                    clientsBody("sheet" to sheet, "headerRow" to header)) } },
                save = { rows -> run("mapping") {
                    update("/mapping", clientsBody("mappings" to rows), "PUT")
                    update("/validate")
                    mapping = false
                } })
            else -> ContactImportReview(session, actions, path, batch, lists, { mapping = true }) { included, list ->
                run("confirm-import") {
                    update("/choice", clientsBody("includedOrdinals" to JSONArray(included.sorted()),
                        "listId" to list.ifEmpty { null }), "PUT")
                    execute(update("/confirm"))
                }
            }
        }
        if (!terminal) {
            val label = session.contacts("add.adding.discard")
            PageButton(label, actions.busy == null) { discard = true }
            NessieConfirm(discard, label, label, session.copy("Cancel"), onConfirm = {
                run("cancel-import") {
                    update("/cancel")
                    session.open(clientsQuery("/comms/customers", "list" to session.clientsParam("list")))
                }
            }, onDismiss = { discard = false })
        }
        PageButton(session.contacts("add.done.close"), actions.busy == null) {
            session.open(clientsQuery("/comms/customers", "list" to session.clientsParam("list"),
                "importId" to if (terminal) "" else id, "pauseImport" to if (terminal) "" else "1"))
        }
    }
}

@Composable
private fun ContactImportMapping(
    session: PageSession, actions: PageActions, batch: JSONObject,
    preview: (String, Int) -> Unit, save: (JSONArray) -> Unit,
) {
    val columns = batch.rows("columns")
    val selection = batch.obj("selection")
    val sheets = batch.rows("sheets").map { it.text("name") }
    var sheet by remember(batch) { mutableStateOf(selection.text("sheet").ifEmpty { sheets.firstOrNull().orEmpty() }) }
    var header by remember(batch) { mutableStateOf(selection.optInt("headerRow", 1).toString()) }
    val existing = batch.rows("mappings").associate { it.optInt("column") to it.obj("destination") }
    val selected = remember(batch) { mutableStateMapOf<Int, String>() }
    val labels = remember(batch) { mutableStateMapOf<Int, String>() }
    if (sheets.isNotEmpty()) {
        ClientsPicker(session.contacts("import.sheet"), sheet, sheets.map { it to it }) { sheet = it }
        ClientsField(session.contacts("import.headerRow"), header) { header = it }
        PageButton(session.contacts("import.changeSheet"), (header.toIntOrNull() ?: 0) in 1..10000 && actions.busy == null) {
            preview(sheet, header.toInt())
        }
    }
    fun chosen(index: Int): String = selected[index] ?: existing[index]?.let {
        if (it.text("kind") == "new") "+new" else it.text("key")
    }.orEmpty()
    fun title(index: Int): String = labels[index] ?: existing[index]?.text("label").orEmpty()
    val options = listOf("" to session.contacts("import.leaveOut")) + batch.rows("properties")
        .filter { it.optBoolean("writable") }.map { it.text("key") to it.clientsLabel() } +
        ("+new" to session.contacts("import.newDetail"))
    columns.forEach { column ->
        val index = column.optInt("index")
        ClientsPicker(column.text("header").ifEmpty { (index + 1).toString() }, chosen(index), options) {
            selected[index] = it
        }
        if (chosen(index) == "+new") ClientsField(session.contacts("import.newDetailName"), title(index)) {
            labels[index] = it
        }
    }
    val valid = columns.isNotEmpty() && columns.all { chosen(it.optInt("index")) != "+new" ||
        title(it.optInt("index")).isNotBlank() }
    PageButton(session.contacts("fields.save"), actions.busy == null && valid) {
        save(JSONArray(columns.map { column ->
            val index = column.optInt("index")
            val key = chosen(index)
            val destination = when (key) {
                "" -> clientsBody("kind" to "ignore")
                "+new" -> {
                    val label = title(index).trim()
                    val previous = existing[index]
                    val slug = Normalizer.normalize(label, Normalizer.Form.NFD).replace(Regex("\\p{M}"), "")
                        .lowercase().replace(Regex("[^a-z0-9]+"), "_").trim('_')
                    val derived = when {
                        (slug.firstOrNull() ?: ' ') !in 'a'..'z' -> "field_" + (index + 1)
                        slug.length == 1 -> slug + "_field"
                        else -> slug.take(63)
                    }
                    val id = if (previous?.text("kind") == "new" && previous.text("label") == label)
                        previous.text("key").ifEmpty { derived } else derived
                    clientsBody("kind" to "new", "label" to label, "key" to id)
                }
                else -> clientsBody("kind" to "existing", "key" to key)
            }
            clientsBody("column" to index, "destination" to destination)
        }))
    }
}

@Composable
private fun ContactImportReview(
    session: PageSession, actions: PageActions, path: String, batch: JSONObject, lists: List<JSONObject>,
    remap: () -> Unit, confirm: (Set<Int>, String) -> Unit,
) {
    val hash = batch.text("mappingHash")
    val read = readPage(session.route.owner to hash, actions.version) {
        val rows = mutableListOf<JSONObject>()
        var cursor = 0
        do {
            val page = session.get(clientsQuery("$path/people", "afterOrdinal" to cursor.toString()))
            rows += page.rows("people")
            val next = page.optInt("nextCursor")
            require(next == 0 || next > cursor)
            cursor = next
        } while (cursor > 0)
        rows
    }
    var list by remember(batch.id) { mutableStateOf(batch.text("listId").ifEmpty { session.clientsParam("list") }) }
    var query by remember(hash) { mutableStateOf("") }
    var problems by remember(hash) { mutableStateOf(false) }
    ClientsRead(session, read, actions, session.contacts("contacts.loadFailed")) { people ->
        val eligible = people.filter { it.isNull("issue") }.map { it.optInt("ordinal") }.toSet()
        var selected by remember(hash, people) { mutableStateOf(eligible) }
        ClientsPicker(session.contacts("lists.title"), list,
            listOf("" to session.contacts("contacts.title")) + lists.map { it.id to it.clientsLabel() }) { list = it }
        PageButton(session.contacts("add.review.columnsChangeLabel"), actions.busy == null, remap)
        ClientsField(session.contacts("add.review.search"), query) { query = it }
        val invalid = people.size - eligible.size
        if (invalid > 0) NessieSwitchRow(session.contacts("add.review.problems", "shown" to invalid), problems,
            { problems = it })
        PageButton(session.contacts("add.review.tickAll")) { selected = eligible }
        PageButton(session.contacts("add.review.untickAll")) { selected = emptySet() }
        people.filter { (!problems || !it.isNull("issue")) &&
            it.clientsLabel().contains(query.trim(), ignoreCase = true) }.forEach { row ->
            val ordinal = row.optInt("ordinal")
            val label = row.clientsLabel().ifEmpty { session.contacts("add.review.noName") }
            if (ordinal in eligible) NessieSwitchRow(label, ordinal in selected,
                { checked -> selected = if (checked) selected + ordinal else selected - ordinal })
            else NessieListRow(title = label, subtitle = row.obj("issue").text("reason"))
        }
        PageButton(session.contacts("add.review.add", "shown" to selected.size),
            selected.isNotEmpty() && actions.busy == null) { confirm(selected, list) }
    }
}
