package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private data class RecordRelation(val relation: JSONObject, val direction: String, val target: String) {
    val id get() = relation.id + ":" + direction
}

@Composable
internal fun RecordRelations(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope,
    record: JSONObject, schema: JSONObject, catalog: JSONObject, role: String,
) {
    val available = catalog.rows("relations").flatMap { relation ->
        listOf("from" to "to", "to" to "from").mapNotNull { (from, to) ->
            if (relation.text(from + "ObjectId") == scope.objectId || relation.isNull(from + "ObjectId")) {
                RecordRelation(relation, from, relation.text(to + "ObjectId"))
            } else null
        }
    }
    NessieSection(title = session.records("profiles.sectionsLabels.relationships")) {
        RecordDoorways(session, actions, scope, record, catalog, role)
        if (available.isEmpty()) {
            PageNote(session.records("profiles.noRelatedRecords"))
            return@NessieSection
        }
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
        // A field may stand for several relations, as HubSpot's do.
        val field = schema.rows("fields").firstOrNull { row ->
            val several = row.optJSONArray("relationIds")
            row.text("relationId") == chosen.relation.id ||
                (0 until (several?.length() ?: 0)).any { several?.optString(it) == chosen.relation.id }
        }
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
            if (chosen.target.isNotEmpty() && catalog.rows("objects").none { it.id == chosen.target }) {
                PageNote(session.records("profiles.missingRelationshipType"))
            }
            if (rows.isEmpty()) PageNote(session.records("profiles.noRelatedRecords"))
            rows.forEach { row ->
                val objectId = segment(row.text("objectId"))
                val recordId = segment(row.text("recordId"))
                if (objectId.isNotEmpty() && recordId.isNotEmpty()) {
                    val kind = if (chosen.target.isNotEmpty()) null else catalog.rows("objects")
                        .firstOrNull { it.id == row.text("objectId") }?.clientsLabel()
                        ?: session.records("profiles.unknownRecordType")
                    NessieListRow(row.clientsLabel(), subtitle = kind, onClick = {
                        session.open(scope.detail(row.text("objectId"), row.text("recordId")))
                    })
                    if (writable) {
                        var confirm by remember(row.text("recordId")) { mutableStateOf(false) }
                        val label = session.records("profiles.unlink")
                        PageButton(label, actions.busy == null) { confirm = true }
                        NessieConfirm(confirm, label, label, session.copy("Cancel"),
                            onConfirm = { change("unlink", row) }, onDismiss = { confirm = false })
                    }
                }
            }
            if (writable && rows.isNotEmpty()) PageNote(session.records("profiles.unlinkHelp"))
            val next = page.text("nextCursor")
            if (cursor.isNotEmpty()) PageButton(session.records("previous")) { cursor = "" }
            if (next.isNotEmpty()) PageButton(session.records("next")) { cursor = next }
            if (writable && result.text("state") !in listOf("input_required", "approval_required")) {
                var target by remember(chosen.id, record.id, actions.version) { mutableStateOf<JSONObject?>(null) }
                // The record picker of a reference field: it pages past 25 and chooses a record type when any fits.
                val targets = if (chosen.target.isNotEmpty()) listOf(chosen.target)
                    else catalog.rows("objects").map { it.id }
                val picker = clientsBody("key" to "relationship:" + chosen.id,
                    "label" to session.records("profiles.relationship"), "targetObjectIds" to JSONArray(targets))
                RecordReferenceField(session, actions, scope, picker, target) { target = it as? JSONObject }
                target?.let { nextRecord ->
                    PageNote(session.linkPreview(chosen, record, nextRecord))
                    if (operation != "link") PageNote(session.copy.text("ClientsRecords", "profiles.replaceParentPreview",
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

private fun PageSession.linkPreview(chosen: RecordRelation, record: JSONObject, target: JSONObject): String {
    val selfLink = chosen.relation.text("fromObjectId") == chosen.relation.text("toObjectId")
    val name = record.clientsLabel()
    val current = if (selfLink) copy.text("ClientsRecords", "profiles.currentRecord", "name" to name) else name
    val other = target.clientsLabel().ifEmpty { records("profiles.linkedRecord") }
    val out = chosen.direction == "from"
    return copy.text("ClientsRecords", "profiles.linkPreview", "from" to if (out) current else other,
        "label" to chosen.relation.clientsLabel(), "to" to if (out) other else current)
}

/** The records that can be made from this one, already linked to it. */
@Composable
private fun RecordDoorways(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope,
    record: JSONObject, catalog: JSONObject, role: String,
) {
    val objects = catalog.obj("mapping").obj("objects")
    val items = when (role) {
        "person", "location" -> listOf("affiliation", "address", "financial_observation", "social")
        "business" -> listOf("location", "affiliation", "address", "financial_observation", "social")
        else -> emptyList()
    }.filter { segment(objects.text(it)).isNotEmpty() }
    var creating by remember(record.id) { mutableStateOf("") }
    items.forEach { item -> PageButton(session.records("profiles.add.$item")) { creating = item } }
    if (creating.isEmpty()) return
    val item = creating
    val field = when (item) { "location" -> "nessie_owned_by"; "affiliation" -> role; else -> "entity" }
    val reference = clientsBody("objectId" to scope.objectId, "recordId" to record.id,
        "displayName" to record.clientsLabel())
    val values = JSONObject().put(field, if (item == "location") JSONArray().put(reference) else reference)
    NessieSheet(title = session.records("profiles.add.$item"), isPresented = true,
        onClose = { if (actions.busy == null) creating = "" }) {
        RecordEditor(session, actions, scope.copy(objectId = objects.text(item)), null, initialValues = values,
            draftContext = "${scope.objectId}/${record.id}/$item/$field") { id, objectId ->
            creating = ""
            session.open(scope.detail(objectId, id))
        }
    }
}
