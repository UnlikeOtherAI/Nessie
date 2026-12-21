package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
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
    recovery: AssignmentRecovery,
    close: () -> Unit,
) {
    if (action == "assign") {
        val current = contact.rows("identities").firstOrNull { it.id == identity?.id }
        if (current == null || authority == null || !contact.optBoolean("canAct") ||
            contact.text("teamId") != session.route.team || authority.text("teamId") != session.route.team) {
            PageNote(session.contacts("contacts.unavailable"))
        } else key(current.id, contact.optInt("revision"), authority.text("provider")) {
            ContactAssignment(session, actions, contact, current, authority, recovery, close)
        }
        return
    }
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    var peer by remember(suggestion?.id) { mutableStateOf(suggestion?.obj("other")?.id.orEmpty()) }
    val merging = action == "merge"
    val read = readPage(listOf(session.route.owner, action, query), actions.version) {
        if (merging) session.get(clientsQuery("$CLIENTS_API/contacts/search", "teamId" to session.route.team,
            "q" to query)).rows("contacts").filter { it.id != contact.id }
        else session.get(clientsQuery("$CLIENTS_API/customers", "teamId" to session.route.team,
            "query" to query)).rows("records")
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
                PageButton(row.clientsLabel(), actions.busy == null && (merging || target != null)) {
                    when {
                        merging -> peer = row.id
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
