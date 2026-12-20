package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.Date
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun RecordJournal(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, schema: JSONObject, id: String, role: String,
) {
    val reference = arrayOf("provider" to scope.provider, "teamId" to scope.team,
        "objectId" to scope.objectId, "recordId" to id)
    NessieSection(title = session.records("personJournal.followUps")) {
        val tasks = readPage(listOf(session.route.owner, scope, id, "tasks"), actions.version) {
            session.get(clientsQuery("$CLIENTS_API/tasks", *reference, "assignee" to "all", "state" to "open",
                "limit" to "3")).rows("items")
        }
        ClientsRead(session, tasks, actions, session.records("fields.loadFailed")) { rows ->
            rows.forEach {
                val task = it.obj("task")
                if (segment(task.id).isNotEmpty()) ClientsLink(task.clientsLabel()) {
                    session.open("/comms/tasks/" + segment(task.id))
                }
            }
        }
        ClientsLink(session.records("personJournal.addFollowUp")) {
            session.open(clientsQuery("/comms/tasks/new", *reference))
        }
        ClientsLink(session.records("personJournal.allFollowUps")) {
            session.open(clientsQuery("/comms/tasks", *reference, "assignee" to "all"))
        }
    }
    if (role != "person" || scope.provider != "deepcrm") return
    val path = "$CLIENTS_API/crm-profiles/" + scope.identity + "/objects/" + segment(scope.objectId) +
        "/records/" + segment(id) + "/journal"
    var entry by remember(id) { mutableStateOf(session.clientsParam("entry").takeIf { it == "note" }.orEmpty()) }
    var cursor by remember(id, actions.version) { mutableStateOf("") }
    NessieSection(title = session.records("personJournal.timeline")) {
        PageButton(session.records("personJournal.addNote")) { entry = "note" }
        PageButton(session.records("personJournal.logInteraction")) { entry = "call" }
        val timeline = readPage(Triple(session.route.owner, path, cursor), actions.version) {
            session.get(clientsQuery("$path/timeline", "limit" to "20", "cursor" to cursor))
        }
        ClientsRead(session, timeline, actions, session.records("fields.loadFailed")) { page ->
            val rows = page.rows("items")
            if (rows.isEmpty()) PageNote(session.records("personJournal.empty"))
            rows.forEach { row ->
                NessieListRow(title = row.text("title").ifEmpty { session.records("personJournal.untitled") },
                    subtitle = row.text("body").ifEmpty { null }, subtitleLines = 12,
                    meta = session.copy.date(row.text("occurredAt")).ifEmpty { null })
                if (row.optBoolean("redacted")) PageNote(session.records("personJournal.someRestricted"))
                if (segment(row.id).isNotEmpty() && segment(row.text("objectId")).isNotEmpty()) {
                    ClientsLink(session.records("recordLifecycle.openRecord")) {
                        session.open(scope.detail(row.text("objectId"), row.id))
                    }
                }
            }
            if (cursor.isNotEmpty()) PageButton(session.records("previous")) { cursor = "" }
            val next = page.text("nextCursor")
            if (next.isNotEmpty()) PageButton(session.records("profiles.showMore")) { cursor = next }
        }
    }
    JournalRelationships(session, actions, scope, path)
    if (entry.isNotEmpty()) {
        NessieSheet(title = session.records(if (entry == "note") "personJournal.addNote" else "personJournal.logInteraction"),
            isPresented = true, onClose = { if (actions.busy == null) entry = "" }) {
            RecordJournalForm(session, actions, schema, path, entry) { entry = ""; actions.refresh() }
        }
    }
}

@Composable
private fun JournalRelationships(session: PageSession, actions: PageActions, scope: ClientsRecordScope, path: String) {
    var cursor by remember(path, actions.version, LocalGrantRevision.current) { mutableStateOf("") }
    val read = readPageWithPolicy(path to cursor, actions.version, true) {
        session.get(clientsQuery("$path/context", "limit" to "20", "cursor" to cursor))
    }
    ClientsRead(session, read, actions, session.records("fields.loadFailed")) { data ->
        for (item in data.rows("items")) {
            val key = item.text("objectId")
            val id = item.text("recordId")
            if (segment(key).isEmpty() || segment(id).isEmpty()) continue
            ClientsLink(item.text("displayName"), item.text("relationship")) { session.open(scope.detail(key, id)) }
        }
        if (cursor.isNotEmpty()) PageButton(session.records("previous")) { cursor = "" }
        val next = data.text("nextCursor")
        if (next.isNotEmpty() && next != cursor) PageButton(session.records("profiles.showMore")) { cursor = next }
    }
}

@Composable
private fun RecordJournalForm(
    session: PageSession, actions: PageActions, schema: JSONObject, path: String, initialKind: String,
    close: () -> Unit,
) {
    val store = rememberClientDraftStore(session, "journal/$path")
    RestoredClientRequest(session, store) { saved ->
        JournalEntry(session, actions, schema, path, initialKind, store, saved, close)
    }
}

@Composable
private fun JournalEntry(
    session: PageSession, actions: PageActions, schema: JSONObject, path: String, initialKind: String,
    store: ClientDraftStore, saved: JSONObject?, close: () -> Unit,
) {
    val entry = saved?.obj("entry")
    var kind by remember { mutableStateOf(entry?.text("kind") ?: initialKind) }
    var title by remember { mutableStateOf(entry?.text("title").orEmpty()) }
    var body by remember { mutableStateOf(entry?.text("body").orEmpty()) }
    var time by remember { mutableStateOf(Date()) }
    var attempt by remember { mutableStateOf(saved) }
    var result by remember { mutableStateOf<JSONObject?>(null) }
    fun submit(token: String = "") {
        actions.submit("journal", session.records("fields.loadFailed")) {
            val response = if (token.isNotEmpty()) session.post("$path/continue",
                clientsBody("continuation" to token, "confirmed" to true))
            else {
                val request = attempt ?: clientsBody("authorityVersion" to schema.text("authorityVersion"),
                    "schemaVersion" to schema.text("schemaVersion"), "entry" to clientsBody("kind" to kind,
                        "title" to title.trim(), "body" to body, "occurredAt" to wireTime(if (kind == "note") Date() else time),
                        "idempotencyKey" to UUID.randomUUID().toString()))
                store.save(request)
                attempt = request
                try {
                    session.post(path, request)
                } catch (failure: PageFailure) {
                    if (failure.details?.text("createAttemptState") == "not_applied") {
                        store.clear()
                        attempt = null
                    }
                    throw failure
                }
            }
            if (response.text("state") in setOf("done", "approval_required")) store.clear()
            result = response
            if (response.text("state") == "done") close()
        }
    }
    if (attempt == null) {
        ClientsPicker(session.records("personJournal.kind"), kind, listOf("note", "call", "meeting", "email",
            "message", "custom").map { it to session.records("personJournal.kinds.$it") }) { kind = it }
        ClientsField(session.records("personJournal.title"), title) { title = it }
        if (kind != "note") LocalDateTimeRow(session.copy, session.records("personJournal.when"), time, { time = it },
            mode = NessieDateMode.DateTime)
        NessiePageMargin {
            NessieTextArea(body, { body = it }, session.records("personJournal.body"))
        }
    } else {
        PageNote(title)
        if (body.isNotBlank()) PageNote(body)
    }
    val outcome = result
    if (outcome == null) {
        val valid = title.isNotBlank() && title.length <= 300 && body.length <= 100_000 &&
            (kind != "note" || body.isNotBlank())
        PageButton(session.records(if (kind == "note") "personJournal.saveNote" else "personJournal.saveInteraction"),
            valid && actions.busy == null) { submit() }
    } else RecordOutcome(session, actions, outcome) { submit(it) }
}

@Composable
internal fun RecordWatch(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, schema: JSONObject, id: String,
) {
    var showing by remember(id) { mutableStateOf(false) }
    PageButton(session.records("watch.title")) { showing = true }
    NessieSheet(title = session.records("watch.title"), isPresented = showing,
        onClose = { if (actions.busy == null) showing = false }) {
        val path = "$CLIENTS_API/crm-profiles/" + scope.identity + "/records/" + segment(id) + "/watch"
        val read = readPage(session.route.owner to path, actions.version) { session.get(path) }
        ClientsRead(session, read, actions, session.records("fields.loadFailed")) { result ->
            val watch = result.obj("watch")
            var level by remember { mutableStateOf(watch.text("level").ifEmpty { "any" }) }
            var criteria by remember { mutableStateOf(watch.text("criteria")) }
            var target by remember { mutableStateOf(watch.text("target").ifEmpty { "me" }) }
            var agent by remember { mutableStateOf(watch.text("agentId")) }
            val exists = result.optJSONObject("watch") != null
            val enabled = watch.optBoolean("enabled")
            if (exists) PageNote(session.records(if (enabled) "watch.health." + watch.text("health") else "watch.paused"))
            ClientsPicker(session.records("watch.changes"), level, listOf("any", "structure", "significant", "custom")
                .map { it to session.records("watch.levels.$it") }) { level = it }
            PageNote(session.records("watch.levelHelp.$level"))
            if (level == "custom") ClientsField(session.records("watch.criteria"), criteria) { criteria = it }
            ClientsPicker(session.records("watch.destination"), target, listOf("me" to session.records("watch.messageMe"),
                "agent" to session.records("watch.tellAgent"))) { target = it }
            val agents = readPage(Triple(session.route.owner, path, target), actions.version) {
                if (target != "agent") emptyList() else {
                    val allowed = session.get("$path/targets").optJSONArray("agentIds")
                    val ids = (0 until (allowed?.length() ?: 0)).mapNotNull { allowed?.optString(it) }.toSet()
                    session.page("/api/v1/agents").rows("data").filter {
                        it.text("agentKind") == "shared" && it.id in ids
                    }
                }
            }
            if (target == "agent") ClientsRead(session, agents, actions, session.records("fields.loadFailed")) {
                ClientsPicker(session.records("watch.agent"), agent, it.map { row -> row.id to row.clientsLabel() }) {
                    agent = it
                }
            }
            fun save(on: Boolean) {
                actions.submit("watch", session.records("fields.loadFailed")) {
                    val request = clientsBody("expectedRevision" to watch.opt("revision"), "enabled" to on,
                        "objectId" to scope.objectId)
                    if (on) {
                        request.put("level", level).put("criteria", criteria.trim()).put("target", target)
                            .put("agentId", if (target == "agent") agent else JSONObject.NULL)
                            .put("authorityVersion", schema.text("authorityVersion"))
                            .put("schemaVersion", schema.text("schemaVersion"))
                    } else listOf("level", "criteria", "target", "agentId").forEach {
                        request.put(it, watch.opt(it) ?: JSONObject.NULL)
                    }
                    session.clientsWrite(path, "PUT", request)
                    showing = false
                    actions.refresh()
                }
            }
            val valid = (level != "custom" || criteria.isNotBlank() && criteria.length <= 2000) &&
                (target != "agent" || agents.value.orEmpty().any { it.id == agent })
            PageButton(session.records(if (!exists) "watch.start" else if (enabled) "watch.save" else "watch.resume"),
                valid && actions.busy == null) { save(true) }
            if (enabled) PageButton(session.records("watch.pause"), actions.busy == null) { save(false) }
        }
    }
}
