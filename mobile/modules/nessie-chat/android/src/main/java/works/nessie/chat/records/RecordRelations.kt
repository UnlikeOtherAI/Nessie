package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private data class RecordRelation(val relation: JSONObject, val direction: String, val target: String) {
    val id get() = relation.id + ":" + direction
}

@Composable
internal fun RecordRelations(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope,
    record: JSONObject, schema: JSONObject, catalog: JSONObject,
) {
    val available = catalog.rows("relations").flatMap { relation ->
        listOf("from" to "to", "to" to "from").mapNotNull { (from, to) ->
            if (relation.text(from + "ObjectId") == scope.objectId || relation.isNull(from + "ObjectId")) {
                RecordRelation(relation, from, relation.text(to + "ObjectId"))
            } else null
        }
    }
    if (available.isEmpty()) return
    NessieSection(title = session.records("profiles.sectionsLabels.relationships")) {
        var selected by remember(scope, record.id) { mutableStateOf(session.clientsParam("relationship")) }
        val chosen = available.firstOrNull { it.id == selected } ?: available.first()
        ClientsPicker(session.records("profiles.relationship"), chosen.id, available.map {
            it.id to (it.relation.clientsLabel() + " · " + session.records(
                if (it.direction == "from") "profiles.outgoing" else "profiles.incoming"))
        }) { selected = it }
        val base = "$CLIENTS_API/crm-profiles/" + scope.identity + "/objects/" + segment(scope.objectId) +
            "/records/" + segment(record.id) + "/relations"
        var cursor by remember(chosen.id) { mutableStateOf("") }
        val path = clientsQuery(base, "relationId" to chosen.relation.id, "relationDirection" to chosen.direction,
            "history" to "false", "cursor" to cursor, "limit" to "25")
        val read = readPage(session.route.owner to path, actions.version) {
            val response = session.page("$base/pending")
            // The API returns an explicit null when there is no unfinished relationship change.
            val pending = when (val data = response.get("data")) {
                JSONObject.NULL -> JSONObject()
                is JSONObject -> data
                else -> throw PageFailure("INVALID_PENDING_RELATION")
            }
            pending to session.get(path)
        }
        var outcome by remember(chosen.id, actions.version) { mutableStateOf<JSONObject?>(null) }
        val field = schema.rows("fields").firstOrNull { it.text("relationId") == chosen.relation.id }
        val mapping = catalog.obj("mapping").obj("relations")
        fun mapped(role: String): Boolean {
            val ids = mapping.optJSONArray(role) ?: return false
            return (0 until ids.length()).any { ids.optString(it) == chosen.relation.id }
        }
        val redacted = record.optJSONArray("redactedKeys")
        val hidden = (0 until (redacted?.length() ?: 0)).any { redacted?.optString(it) == field?.text("key") }
        val replacement = when {
            mapped("legal_parent") || mapped("physical_parent") -> "replace_parent"
            mapped("current_turnover") -> "replace_reference"
            else -> null
        }
        val old = record.obj("values").obj(field?.text("key").orEmpty())
        val operation = if (old.text("recordId").isEmpty()) "link" else replacement ?: "link"
        val writable = catalog.obj("capabilities").obj("associationWrite").text("state") == "ready" &&
            !hidden && (field?.optBoolean("readOnly") != true || field.obj("config").optBoolean("nativeRelationWritable") ||
                replacement != null) && (replacement == null || chosen.direction != "to") &&
            (chosen.target.isEmpty() || catalog.rows("objects").any { it.id == chosen.target }) &&
            listOf("affiliation_person", "affiliation_business", "affiliation_location", "observation_entity").none(::mapped)
        fun change(operation: String, target: JSONObject) {
            actions.submit("relation", session.records("fields.loadFailed")) {
                val body = clientsBody("authorityVersion" to catalog.text("authorityVersion"),
                    "schemaVersion" to catalog.text("schemaVersion"), "direction" to chosen.direction,
                    "relationId" to chosen.relation.id, "operation" to operation, "confirmed" to true,
                    "targetObjectId" to target.text("objectId"),
                    "targetRecordId" to target.text("recordId").ifEmpty { target.id })
                if (operation.startsWith("replace_")) body.put("displacedRecordId", old.getString("recordId"))
                outcome = session.post(base, body)
                if (outcome?.text("state") == "done") actions.refresh()
            }
        }
        ClientsRead(session, read, actions, session.records("fields.loadFailed")) { (pending, page) ->
            val result = outcome ?: pending
            if (result.text("state").isNotEmpty()) RecordOutcome(session, actions, result) { token ->
                actions.submit("relation-confirm", session.records("fields.loadFailed")) {
                    outcome = session.post("$base/continue", clientsBody("continuation" to token, "confirmed" to true))
                    if (outcome?.text("state") == "done") actions.refresh()
                }
            }
            val rows = page.rows("records")
            if (rows.isEmpty()) PageNote(session.records("profiles.noRelatedRecords"))
            rows.forEach { row ->
                val objectId = segment(row.text("objectId"))
                val recordId = segment(row.text("recordId"))
                if (objectId.isNotEmpty() && recordId.isNotEmpty()) {
                    ClientsLink(row.clientsLabel()) {
                        session.open(scope.detail(row.text("objectId"), row.text("recordId")))
                    }
                    if (writable) {
                        var confirm by remember(row.text("recordId")) { mutableStateOf(false) }
                        val label = session.records("profiles.unlink")
                        PageButton(label, actions.busy == null) { confirm = true }
                        NessieConfirm(confirm, label, label, session.copy("Cancel"),
                            onConfirm = { change("unlink", row) }, onDismiss = { confirm = false })
                    }
                }
            }
            val next = page.text("nextCursor")
            if (cursor.isNotEmpty()) PageButton(session.records("previous")) { cursor = "" }
            if (next.isNotEmpty()) PageButton(session.records("next")) { cursor = next }
            if (writable && chosen.target.isNotEmpty() && result.text("state") !in
                listOf("input_required", "approval_required")) {
                var target by remember(chosen.id, record.id, actions.version) { mutableStateOf<JSONObject?>(null) }
                RecordRelationPicker(session, actions, scope, chosen) { target = it }
                target?.let { nextRecord ->
                    if (operation == "link") PageNote(nextRecord.clientsLabel())
                    else PageNote(session.copy.text("ClientsRecords", "profiles.replaceParentPreview",
                        "previous" to old.clientsLabel(), "next" to nextRecord.clientsLabel()))
                    val label = when (operation) {
                        "replace_parent" -> "profiles.replaceParent"
                        "replace_reference" -> "profiles.replaceTurnover"
                        else -> "profiles.link"
                    }
                    PageButton(session.records(label), actions.busy == null) { change(operation, nextRecord) }
                }
            }
        }
    }
}

@Composable
private fun RecordRelationPicker(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope,
    chosen: RecordRelation, onSelect: (JSONObject) -> Unit,
) {
    var showing by remember(chosen.id) { mutableStateOf(false) }
    PageButton(session.records("profiles.chooseRecord"), actions.busy == null) { showing = true }
    NessieSheet(title = session.records("profiles.chooseRecord"), isPresented = showing,
        onClose = { showing = false }) {
        var draft by remember { mutableStateOf("") }
        var query by remember { mutableStateOf("") }
        val read = readPage(Triple(session.route.owner, chosen.target, query), actions.version) {
            session.get(clientsQuery("$CLIENTS_API/crm-records/objects", "teamId" to scope.team,
                "objectId" to chosen.target, "query" to query, "limit" to "25")).rows("records")
        }
        ClientsField(session.records("profiles.searchRecords"), draft) { draft = it }
        PageButton(session.records("profiles.searchRecords"), draft.trim() != query) { query = draft.trim() }
        ClientsRead(session, read, actions, session.records("fields.loadFailed")) { rows ->
            rows.filter {
                it.text("teamId") == scope.team && it.text("provider") == scope.provider &&
                    it.text("objectId") == chosen.target && segment(it.id).isNotEmpty()
            }.forEach { row ->
                PageButton(row.clientsLabel(), actions.busy == null) { showing = false; onSelect(row) }
            }
        }
    }
}
