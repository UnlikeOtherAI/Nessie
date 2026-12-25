package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private val endedImportStates = setOf("completed", "expired", "cancelled")
private val stoppedImportStates =
    setOf("blocked", "approval_required", "input_required", "denied", "cancelled", "expired")

/** Where the import stands, read off the batch alone, as the web's lifecycle does. */
private fun importPhase(batch: JSONObject): String {
    val state = batch.text("state")
    val counts = batch.obj("counts")
    val pending = counts.optInt("pending")
    return when {
        state == "reading" || state == "source" -> "reading"
        state in endedImportStates -> "done"
        state == "importing" || batch.rows("rows").isNotEmpty() || pending < counts.optInt("total") ->
            if (pending == 0) "done" else "adding"
        state == "ready" -> "adding"
        batch.text("mappingHash").isNotEmpty() -> "review"
        else -> "columns"
    }
}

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
    var lost by remember(id) { mutableStateOf("") }
    var made by remember(id) { mutableStateOf<List<JSONObject>>(emptyList()) }
    if (lost.isNotEmpty()) {
        PageNote(lost)
        PageButton(session.contacts("add.close")) {
            session.open(clientsQuery("/comms/customers", "list" to session.clientsParam("list")))
        }
        return
    }
    ClientsRead(session, read, actions, session.contacts("import.errors.unavailable")) { original ->
        val batch = updated ?: original
        val phase = importPhase(batch)
        val counts = batch.obj("counts")
        val hash = batch.text("mappingHash")
        suspend fun update(suffix: String, body: JSONObject = JSONObject(), method: String = "POST"): JSONObject {
            val latest = session.clientsWrite(path + suffix, method, body)
            require(latest.id == id && latest.text("teamId") == session.route.team)
            updated = latest
            return latest
        }
        fun run(action: String, block: suspend () -> Unit) = actions.submitRecovering(action, { error ->
            val words = session.listFailure(error) ?: session.importFailure(error)
            if (importContextLost(error)) lost = words
            words
        }, block)
        suspend fun execute(start: JSONObject) {
            pause = false
            var current = start
            while (!pause && current.text("state") in listOf("ready", "importing") &&
                current.obj("counts").optInt("pending") > 0) {
                current = update("/execute-next-page", clientsBody("mappingHash" to current.text("mappingHash")))
            }
        }
        /** Writes what is left: a blocked import asks for its next page, any other is confirmed first. */
        suspend fun begin(current: JSONObject) {
            val state = current.text("state")
            val next = when {
                state == "blocked" && importPhase(current) == "adding" && current.text("mappingHash").isNotEmpty() ->
                    update("/execute-next-page", clientsBody("mappingHash" to current.text("mappingHash")))
                state == "ready" || state == "importing" -> current
                else -> update("/confirm")
            }
            execute(next)
        }
        // Reading and preparing write nothing, so they happen without being asked; a failure waits for Retry.
        if (phase == "reading") LaunchedEffect(batch, actions.busy, actions.error) {
            if (actions.busy == null && actions.error == null) {
                run("advance-import") { update(if (batch.text("state") == "reading") "/read" else "/prepare") }
            }
        }
        val source = batch.obj("source")
        val sourceName = source.text("filename").ifEmpty { source.text("label") }.ifEmpty {
            when (source.text("kind")) {
                "text" -> session.contacts("add.theText")
                "linkedin" -> "LinkedIn"
                "mailchimp" -> "Mailchimp"
                else -> source.text("kind")
            }
        }
        if (phase != "review") PageNote(sourceName)
        if (phase != "reading" && (batch.obj("notice").length() > 0 || batch.text("state") in stoppedImportStates)) {
            PageNote(session.importNotice(batch))
        }
        when (phase) {
            "reading" -> {
                PageNote(session.contacts("add.reading." + when (source.text("kind")) {
                    "upload", "document" -> "file"
                    else -> source.text("kind")
                }, "name" to source.text("filename")))
                val soFar = batch.obj("reading").optInt("rows")
                if (soFar > 0) PageNote(session.contactsCount("add.reading.soFar", soFar))
                if (actions.error != null) PageButton(session.contacts("import.retry"), actions.busy == null) {
                    actions.clearError()
                }
            }
            "done" -> ContactImportDone(session, actions, path, batch, lists + made, authority,
                more = { run("receipt-page") {
                    val after = batch.optInt("nextRowCursor").toString()
                    val more = session.get(clientsQuery(path, "afterOrdinal" to after))
                    require(more.id == id && more.text("teamId") == session.route.team)
                    updated = more.put("rows", JSONArray(batch.rows("rows") + more.rows("rows")))
                } },
                retry = { ordinal -> run("retry-row") {
                    update("/retry-row", clientsBody("mappingHash" to hash, "ordinal" to ordinal))
                } })
            "adding" -> {
                val total = counts.optInt("total")
                val done = total - counts.optInt("pending")
                val running = actions.busy == "execute-import" || actions.busy == "confirm-import"
                val title = if (running) session.contactsCount("add.adding.title", total)
                else session.contacts("add.adding.pausedTitle")
                NessieSectionHeader(title)
                PageNote(session.contacts(if (running) "add.adding.text" else "add.adding.pausedText"))
                NessiePageMargin { NessieProgressBar(done.toFloat() / maxOf(1, total), title) }
                PageNote(session.contacts("add.adding.progress", "added" to done, "total" to total))
                if (running) PageButton(session.contacts("import.pause")) { pause = true }
                else PageButton(session.contacts("import.resume"), actions.busy == null) {
                    run("execute-import") { begin(batch) }
                }
            }
            else -> if (phase == "columns" || mapping) {
                ContactImportMapping(session, actions, batch,
                    preview = { sheet, header -> run("preview") {
                        update("/preview", clientsBody("sheet" to sheet, "headerRow" to header))
                    } },
                    suggest = { run("suggest") { update("/suggest") } },
                    back = if (hash.isNotEmpty()) ({ mapping = false }) else null,
                    save = { rows -> run("mapping") {
                        update("/mapping", clientsBody("mappings" to rows), "PUT")
                        mapping = false
                    } })
            } else {
                ContactImportReview(session, actions, path, batch, lists + made, sourceName, { mapping = true },
                    lost = { lost = it }) { included, list, chosen ->
                    run("confirm-import") {
                        val listId = session.resolveList(list) { next ->
                            made = listOf(JSONObject().put("id", next.id).put("name", list.name.trim()))
                            chosen(next)
                        }
                        update("/choice", clientsBody("includedOrdinals" to JSONArray(included.sorted()),
                            "listId" to listId.ifEmpty { null }), "PUT")
                        begin(update("/confirm"))
                    }
                }
            }
        }
        if (phase != "done") {
            val label = session.contacts("add.adding.discard")
            PageButton(label, actions.busy == null) { discard = true }
            NessieConfirm(discard, label, label, session.copy("Cancel"), onConfirm = {
                run("cancel-import") {
                    update("/cancel")
                    session.open(clientsQuery("/comms/customers", "list" to session.clientsParam("list")))
                }
            }, onDismiss = { discard = false })
        }
        val ended = phase == "done"
        PageButton(session.contacts(if (ended) "add.done.close" else "add.close"), actions.busy == null) {
            session.open(clientsQuery("/comms/customers", "list" to session.clientsParam("list"),
                "importId" to if (ended) "" else id, "pauseImport" to if (ended) "" else "1"))
        }
    }
}

/** Why an import is standing still, by its code; the server's own message is never shown. */
private fun PageSession.importNotice(batch: JSONObject): String {
    val code = batch.obj("notice").text("code")
    val state = batch.text("state")
    return when {
        code == "UNCERTAIN_WRITES" -> contacts("import.uncertainCaution")
        state in stoppedImportStates && state != "blocked" -> contacts("import.states.$state")
        code.isNotEmpty() -> importCodeText(code)
        else -> contacts("import.states.blocked")
    }
}
