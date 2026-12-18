package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import works.nessie.ui.*

private fun JSONObject.affiliationValue(field: String): Any? {
    val hidden = optJSONArray("redactedKeys")
    if ((0 until (hidden?.length() ?: 0)).any { hidden?.optString(it) == field }) return null
    return obj("values").opt(field)
}

@Composable
internal fun RecordAffiliations(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, record: JSONObject,
    schema: JSONObject, catalog: JSONObject, role: String,
) {
    if (role == "affiliation") {
        val end = schema.rows("fields").firstOrNull { it.text("key") == "end_date" }
        val hidden = record.optJSONArray("redactedKeys")
        if (end != null && !end.optBoolean("readOnly") && record.obj("values").isNull("end_date") &&
            (0 until (hidden?.length() ?: 0)).none { hidden?.optString(it) == "end_date" }) {
            EndRecordAffiliation(session, actions, scope, schema, record)
        }
        return
    }
    val mapping = catalog.obj("mapping")
    val objectId = mapping.obj("objects").text("affiliation")
    if (role !in listOf("person", "business", "location") || segment(objectId).isEmpty()) return
    val relations = mapping.obj("relations").optJSONArray("affiliation_$role")
    val ids = (0 until (relations?.length() ?: 0)).mapNotNull { relations?.optString(it) }
    val target = scope.copy(kind = "objects", objectId = objectId)
    val path = "$CLIENTS_API/crm-profiles/" + scope.identity + "/objects/" + segment(scope.objectId) +
        "/records/" + segment(record.id) + "/relations"
    val read = readPage(Triple(session.route.owner, path, role), actions.version) {
        val refs = mutableSetOf<String>()
        var incomplete = false
        for (relationId in ids) {
            val relation = catalog.rows("relations").first { it.id == relationId }
            val direction = if (relation.text("fromObjectId") == scope.objectId) "from" else "to"
            var cursor = ""
            val seen = mutableSetOf<String>()
            for (index in 0 until 20) {
                val page = session.get(clientsQuery(path, "relationId" to relationId, "limit" to "100",
                    "cursor" to cursor, "relationDirection" to direction))
                page.rows("records").forEach {
                    require(it.text("objectId") == objectId && segment(it.text("recordId")).isNotEmpty())
                    refs.add(it.text("recordId"))
                }
                require(refs.size <= 500)
                cursor = page.text("nextCursor")
                if (cursor.isEmpty()) break
                require(seen.add(cursor))
            }
            incomplete = incomplete || cursor.isNotEmpty()
        }
        val rows = refs.mapNotNull { id ->
            try {
                val result = session.get(target.base + "/records/" + segment(id))
                val row = result.obj("record")
                val link = row.affiliationValue(role) as? JSONObject
                row.takeIf { target.accepts(result.obj("schema")) && row.id == id &&
                    link != null && link.text("recordId") == record.id && link.text("objectId") == scope.objectId }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { incomplete = true; null }
        }
        rows to incomplete
    }
    var creating by remember(record.id) { mutableStateOf(false) }
    NessieSection(title = session.records("profiles.sectionsLabels.affiliations")) {
        PageButton(session.records("profiles.add.affiliation")) { creating = true }
        ClientsRead(session, read, actions, session.records("profiles.affiliationHistory.incomplete")) { (rows, partial) ->
            if (partial) NessieErrorState(session.records("profiles.affiliationHistory.incomplete"), onRetry = actions::refresh)
            if (rows.isEmpty() && !partial) PageNote(session.records("profiles.affiliationHistory.empty"))
            val today = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(Date())
            val groups = rows.sortedByDescending { it.affiliationValue("start_date") as? String }.groupBy { row ->
                val hidden = row.optJSONArray("redactedKeys")
                val start = row.affiliationValue("start_date") as? String
                val end = row.affiliationValue("end_date") as? String
                when {
                    (0 until (hidden?.length() ?: 0)).any { hidden?.optString(it) in listOf("start_date", "end_date") } ->
                        "unknown"
                    !end.isNullOrEmpty() && end < today -> "past"
                    !start.isNullOrEmpty() && start > today -> "upcoming"
                    else -> "current"
                }
            }
            listOf("current", "upcoming", "past", "unknown").forEach { group ->
                groups[group]?.let { items ->
                    PageNote(session.records("profiles.affiliationHistory.$group"))
                    items.forEach { row ->
                        val title = listOf("business", "location").mapNotNull {
                            (row.affiliationValue(it) as? JSONObject)?.clientsLabel()?.takeIf(String::isNotEmpty)
                        }.joinToString(" · ").ifEmpty { row.clientsLabel() }
                        val detail = listOf("title", "role", "start_date", "end_date").mapNotNull {
                            row.affiliationValue(it) as? String
                        }.joinToString(" · ")
                        ClientsLink(title, detail.ifEmpty { null }) { session.open(scope.detail(objectId, row.id)) }
                    }
                }
            }
        }
    }
    NessieSheet(title = session.records("profiles.add.affiliation"), isPresented = creating,
        onClose = { if (actions.busy == null) creating = false }) {
        val link = clientsBody("objectId" to scope.objectId, "recordId" to record.id,
            "displayName" to record.clientsLabel())
        RecordEditor(session, actions, target, null, initialValues = clientsBody(role to link)) { id, objectType ->
            creating = false
            session.open(scope.detail(objectType, id))
        }
    }
}

@Composable
private fun EndRecordAffiliation(
    session: PageSession, actions: PageActions, scope: ClientsRecordScope, schema: JSONObject, record: JSONObject,
) {
    var showing by remember(record.id) { mutableStateOf(false) }
    val label = session.records("profiles.endAffiliation")
    PageButton(label) { showing = true }
    NessieSheet(title = label, isPresented = showing, onClose = { if (actions.busy == null) showing = false }) {
        var date by remember { mutableStateOf(Date()) }
        var outcome by remember { mutableStateOf<JSONObject?>(null) }
        val formatted = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(date)
        val start = (record.affiliationValue("start_date") as? String).orEmpty().take(10)
        fun submit(token: String = "") {
            actions.submit("end-affiliation", session.records("fields.loadFailed")) {
                val result = if (token.isNotEmpty()) session.post(scope.base + "/continue",
                    clientsBody("continuation" to token, "confirmed" to true))
                else session.clientsWrite(scope.base + "/records/" + segment(record.id), "PATCH",
                    clientsBody("authorityVersion" to schema.text("authorityVersion"),
                        "schemaVersion" to schema.text("schemaVersion"), "version" to record.opt("version"),
                        "values" to clientsBody("end_date" to formatted)))
                outcome = result
                if (result.text("state") == "done") { showing = false; actions.refresh() }
            }
        }
        val result = outcome
        if (result != null) RecordOutcome(session, actions, result) { submit(it) }
        else {
            NessieDateField(session.records("profiles.endDate"), date, { date = it }, locale = session.copy.locale)
            if (formatted < start) PageNote(session.records("profiles.endDateBeforeStart"))
            PageButton(label, formatted >= start && actions.busy == null) { submit() }
        }
    }
}

