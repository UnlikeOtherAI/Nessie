package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal fun JSONObject.requireContactDirectory(): JSONObject = apply {
    require(rows("scopes").all { it.text("status") == "ready" })
}

/** null means that the edited text has not been searched yet. */
internal data class ContactSearch(val text: String = "", val query: String? = "") {
    fun edit(value: String): ContactSearch {
        val term = value.trim()
        return ContactSearch(value, if (term.isEmpty()) "" else query?.takeIf { it == term })
    }

    fun submit() = copy(query = text.trim())
}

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
    other: String = "",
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
    var search by remember { mutableStateOf(ContactSearch()) }
    var peer by remember(suggestion?.id, other) { mutableStateOf(suggestion?.let {
        val one = it.obj("contact")
        if (one.id == contact.id) it.obj("other").id else one.id
    } ?: other) }
    val merging = action == "merge"
    if (peer.isNotEmpty()) {
        ContactMergeReview(session, actions, contact.id, peer, suggestion, close)
        return
    }
    fun link(recordKey: JSONObject, target: String, suggestionId: String = "") {
        actions.submit("link", session.contacts("assignment.saveFailed")) {
            val body = clientsBody("key" to recordKey)
            if (suggestionId.isNotEmpty()) body.put("suggestionId", suggestionId)
            session.clientsWrite(contactApi(contact.id) + "/record-link", "PUT", body)
            close()
            session.open(target)
        }
    }
    // The address named a suggestion that somebody has answered since.
    val review = session.clientsParam("review")
    if (merging && review.isNotEmpty() && review != "choose") {
        NessieNotice(session.contacts("merge.gone"))
        return
    }
    if (merging) PageNote(session.contacts("merge.pick.description"))
    ClientsField(session.contacts(if (merging) "merge.pick.search" else "contacts.search"), search.text) {
        search = search.edit(it)
    }
    PageButton(session.contacts("contacts.search")) { search = search.submit() }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    val query = search.query ?: return
    if (merging && query.isEmpty()) {
        PageNote(session.contacts("merge.pick.hint"))
        return
    }
    if (!merging && query.isEmpty()) contact.rows("suggestions")
        .filter { it.text("kind") == "link" && it.optJSONObject("record") != null }.forEach { row ->
            val record = row.obj("record")
            val target = session.contactRecordPath(record.obj("key"), authority)
            PageButton(session.contacts("assignment.suggested") + " · " + record.clientsLabel(),
                actions.busy == null && target != null && contact.optBoolean("canAct")) {
                if (target != null) link(record.obj("key"), target, row.id)
            }
        }
    val read = readPage(listOf(session.route.owner, action, query), actions.version) {
        if (merging) session.get(clientsQuery("$CLIENTS_API/contacts/search", "teamId" to session.route.team,
            "q" to query)).rows("contacts").filter { it.id != contact.id }
        else session.get(clientsQuery("$CLIENTS_API/customers", "teamId" to session.route.team,
            "query" to query)).requireContactDirectory().rows("records")
    }
    ClientsRead(session, read, actions, session.contacts(
        if (merging) "merge.pick.failed" else "assignment.searchFailed")) { rows ->
        if (rows.isEmpty()) PageNote(session.contacts(if (merging) "merge.pick.empty" else "contacts.noMatch"))
        rows.forEach { row ->
            if (merging) ContactSide(session, row) { if (actions.busy == null) peer = row.id }
            else {
                val recordKey = row.obj("key")
                val target = session.contactRecordPath(recordKey, authority)
                PageButton(row.clientsLabel(), actions.busy == null && target != null) {
                    if (target != null) link(recordKey, target)
                }
            }
        }
    }
}
