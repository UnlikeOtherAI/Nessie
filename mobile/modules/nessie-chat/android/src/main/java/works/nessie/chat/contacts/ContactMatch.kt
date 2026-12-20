package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun ContactMatch(
    session: PageSession,
    actions: PageActions,
    contact: JSONObject,
    identity: JSONObject?,
    action: String,
    authority: JSONObject?,
    suggestion: JSONObject?,
    close: () -> Unit,
) {
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var kind by remember { mutableStateOf("person") }
    var peer by remember(suggestion?.id) { mutableStateOf(suggestion?.obj("other")?.id.orEmpty()) }
    val merging = action == "merge"
    val assigning = action == "assign" && identity != null
    val read = readPage(listOf(session.route.owner, action, kind, query), actions.version) {
        if (merging) session.get(clientsQuery("$CLIENTS_API/contacts/search", "teamId" to session.route.team,
            "q" to query)).rows("contacts").filter { it.id != contact.id }
        else if (kind == "person") session.get(clientsQuery("$CLIENTS_API/customers", "teamId" to session.route.team,
            "query" to query)).rows("records")
        else {
            val provider = session.get("$CLIENTS_API/crm-authorities").rows("authorities")
                .first { it.text("teamId") == session.route.team }.text("provider")
            val catalog = session.get("$CLIENTS_API/crm-profiles/" + segment(provider) + "/" +
                segment(session.route.team) + "/catalog")
            val objectId = catalog.obj("mapping").obj("objects").text(kind)
            require(kind != "location" || objectId.isNotEmpty())
            session.get(clientsQuery("$CLIENTS_API/crm-records/" + if (kind == "business") "businesses" else "objects",
                "teamId" to session.route.team, "query" to query, "objectId" to objectId,
                "limit" to "10")).rows("records")
        }
    }
    fun assign(row: JSONObject?) {
        val item = identity ?: return
        val recordKey = row?.optJSONObject("key") ?: row
        val target = recordKey?.let {
            clientsBody("kind" to kind, "provider" to it.text("provider"), "objectId" to it.text("objectId"),
                "recordId" to it.text("recordId").ifEmpty { it.id })
        }
        val current = item.optJSONObject("assignment")
        val expected = current?.let {
            clientsBody("kind" to it.text("kind"), "provider" to it.text("provider"),
                "objectId" to it.text("objectId"), "recordId" to it.text("recordId"))
        }
        actions.submit("assign", session.contacts("contacts.unavailable")) {
            val result = session.clientsWrite(contactApi(contact.id) + "/identities/" + segment(item.id) + "/assignment",
                "PUT", clientsBody("requestId" to UUID.randomUUID().toString(),
                    "expectedRevision" to contact.optInt("revision"), "expectedTarget" to expected, "target" to target))
            close()
            val resultId = result.text("contactId")
            if (resultId.isNotEmpty() && resultId != contact.id) session.open(contactPath(resultId))
            else actions.refresh()
        }
    }
    if (assigning) {
        ClientsPicker(session.contacts("assignment.assign"), kind, listOf("person", "business", "location").map {
            it to session.copy.text("ClientsRecords", "profiles.roles.$it")
        }) { kind = it }
        if (identity?.optJSONObject("assignment") != null) {
            PageButton(session.contacts("assignment.unlink"), actions.busy == null) { assign(null) }
        }
    }
    if (peer.isNotEmpty()) {
        val details = readPage(Triple(session.route.owner, contact.id, peer), actions.version) {
            val other = session.get(contactApi(peer)).obj("contact")
            require(other.text("teamId") == session.route.team && other.id != contact.id)
            other
        }
        ClientsRead(session, details, actions, session.contacts("contacts.unavailable")) { other ->
            ContactMerge(session, actions, contact, other, suggestion?.id.orEmpty(), close)
        }
    } else {
        ClientsField(session.contacts("contacts.search"), search) { search = it }
        PageButton(session.contacts("contacts.search")) { query = search.trim() }
        ClientsRead(session, read, actions, session.contacts("contacts.unavailable")) { rows ->
            if (rows.isEmpty()) PageNote(session.contacts("contacts.noMatch"))
            rows.forEach { row ->
                val recordKey = row.obj("key")
                val target = session.contactRecordPath(recordKey, authority)
                PageButton(row.clientsLabel(), actions.busy == null && (merging || (assigning && kind != "person") || target != null)) {
                    when {
                        merging -> peer = row.id
                        assigning -> assign(row)
                        target != null -> actions.submit("link", session.contacts("contacts.unavailable")) {
                            session.clientsWrite(contactApi(contact.id) + "/record-link", "PUT",
                                clientsBody("key" to recordKey))
                            close()
                            session.open(target)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ContactMerge(
    session: PageSession,
    actions: PageActions,
    first: JSONObject,
    second: JSONObject,
    suggestion: String,
    close: () -> Unit,
) {
    val left = first.obj("recordLink").obj("key")
    val right = second.obj("recordLink").obj("key")
    val conflict = left.text("recordId").isNotEmpty() && right.text("recordId").isNotEmpty() &&
        left.text("provider") == right.text("provider") && left.text("teamId") == right.text("teamId") &&
        left.text("recordId") != right.text("recordId")
    fun firstSeen(contact: JSONObject) = contact.rows("identities").map { it.text("firstSeenAt") }
        .filter { it.isNotEmpty() }.minOrNull() ?: contact.text("lastSeenAt")
    val initial = when {
        left.text("recordId").isEmpty() != right.text("recordId").isEmpty() ->
            if (left.text("recordId").isNotEmpty()) first.id else second.id
        firstSeen(first) <= firstSeen(second) -> first.id
        else -> second.id
    }
    var keep by remember(first.id, second.id) { mutableStateOf(initial) }
    var record by remember(keep) { mutableStateOf("survivor") }
    val deep = left.text("provider") == "deepcrm"
    var mergeRecords by remember(first.id, second.id) { mutableStateOf(deep) }
    var confirm by remember { mutableStateOf(false) }
    val survivor = if (keep == first.id) first else second
    val merged = if (keep == first.id) second else first
    val label = session.copy.text("ClientsWork", "merge.submit")
    PageNote(session.copy.text("ClientsWork", "merge.description"))
    ClientsPicker(session.copy.text("ClientsWork", "merge.keepContact"), keep,
        listOf(first.id to first.clientsLabel(), second.id to second.clientsLabel())) { keep = it }
    if (conflict) {
        ClientsPicker(session.copy.text("ClientsWork", "merge.keepRecord"), record,
            listOf("survivor" to survivor.obj("recordLink").obj("record").clientsLabel(),
                "merged" to merged.obj("recordLink").obj("record").clientsLabel())) { record = it }
        NessieSwitchRow(session.copy.text("ClientsWork", if (deep) "merge.deepCrm" else "merge.hubSpot"),
            mergeRecords, { mergeRecords = it })
    }
    val canWrite = survivor.optBoolean("canAct") && merged.optBoolean("canAct")
    PageButton(label, canWrite && actions.busy == null) { confirm = true }
    NessieConfirm(confirm, label, label, session.copy("Cancel"), onConfirm = {
        actions.submit("merge", session.copy.text("ClientsWork", "merge.failed")) {
            val body = clientsBody("mergedContactId" to merged.id, "survivorRevision" to survivor.optInt("revision"),
                "mergedRevision" to merged.optInt("revision"))
            if (suggestion.isNotEmpty()) body.put("suggestionId", suggestion)
            if (conflict) body.put("crm", clientsBody("keepRecordOf" to record, "mergeRecords" to mergeRecords))
            val id = try {
                session.post(contactApi(survivor.id) + "/merge", body).text("survivorId").ifEmpty { survivor.id }
            } catch (failure: PageFailure) {
                if (failure.code !in listOf("CRM_APPROVAL_REQUIRED", "CONTACT_MERGED") ||
                    failure.details?.text("survivorId") != survivor.id) throw failure
                survivor.id
            }
            close()
            if (id != first.id) session.open(contactPath(id))
            else {
                session.clientsUpdate("review" to "", "link" to "")
                actions.refresh()
            }
        }
    }, onDismiss = { confirm = false })
}
