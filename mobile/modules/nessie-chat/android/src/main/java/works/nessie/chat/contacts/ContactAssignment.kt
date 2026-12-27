package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

internal data class AssignmentTarget(val kind: String, val provider: String, val objectId: String, val recordId: String) {
    fun wire() = clientsBody("kind" to kind, "provider" to provider, "objectId" to objectId, "recordId" to recordId)
}

internal fun assignmentTarget(
    kind: String, row: JSONObject, authority: JSONObject, team: String, objectId: String,
): AssignmentTarget? {
    val person = kind == "person"
    val record = if (person) row.obj("key") else row
    val provider = record.text("provider")
    if (authority.text("provider") != provider || authority.text("teamId") != team) return null
    if (person && !matchesRecordTeam(team, provider, record.text("teamId"), authority.text("teamId"),
            authority.text("provider"), authority.text("externalTeamId"))) return null
    if (!person && record.text("teamId").ifBlank { team } != team) return null
    val recordId = if (person) record.text("recordId") else record.id
    val type = if (person) objectId else record.text("objectId")
    if (objectId.isNotBlank() && type != objectId) return null
    if (segment(type).isEmpty() || segment(recordId).isEmpty()) return null
    return AssignmentTarget(kind, provider, type, recordId)
}

// Lives with the reader owner, above the protected reads. Keep identifiers only.
// The original preconditions must survive even when a new read sees a later revision.
internal data class PendingAssignment(
    val contactId: String, val identityId: String, val target: AssignmentTarget,
    val revision: Int, val previous: AssignmentTarget?, val requestId: String,
)

internal class AssignmentRecovery {
    var pending by mutableStateOf<PendingAssignment?>(null)
        private set

    fun forAddress(contact: String, identity: String, provider: String) = pending?.takeIf {
        it.contactId == contact && it.identityId == identity && it.target.provider == provider
    }

    fun created(contact: String, identity: String, target: AssignmentTarget, revision: Int, previous: AssignmentTarget?) {
        pending = PendingAssignment(contact, identity, target, revision, previous, UUID.randomUUID().toString())
    }

    fun resolved(requestId: String) {
        if (pending?.requestId == requestId) pending = null
    }
}

@Composable
internal fun ContactAssignment(
    session: PageSession, actions: PageActions, contact: JSONObject, identity: JSONObject,
    authority: JSONObject, recovery: AssignmentRecovery, close: () -> Unit,
) {
    val team = session.route.team
    val provider = authority.text("provider")
    val failure = session.inbox("crm.assignment.crmFailed")
    val saveFailure = session.inbox("crm.assignment.saveFailed")
    val current = identity.optJSONObject("assignment")
    val previous = current?.let {
        AssignmentTarget(it.text("kind"), it.text("provider"), it.text("objectId"), it.text("recordId"))
    }
    val created = recovery.forAddress(contact.id, identity.id, provider)
    var attempt by remember { mutableStateOf<Pair<AssignmentTarget?, String>?>(null) }
    suspend fun assign(target: AssignmentTarget?) {
        val saved = recovery.forAddress(contact.id, identity.id, provider)?.takeIf { it.target == target }
        val request = attempt?.takeIf { it.first == target } ?: (target to (saved?.requestId ?: UUID.randomUUID().toString()))
        attempt = request
        val expected = if (saved != null) saved.previous else previous
        val result = session.clientsWrite(contactApi(contact.id) + "/identities/" + segment(identity.id) + "/assignment",
            "PUT", clientsBody("requestId" to request.second, "expectedRevision" to (saved?.revision ?: contact.optInt("revision")),
                "expectedTarget" to expected?.wire(), "target" to target?.wire()))
        recovery.resolved(request.second)
        close()
        val resultId = result.text("contactId")
        if (resultId.isNotEmpty() && resultId != contact.id) session.open(contactPath(resultId))
        else actions.refresh()
    }
    val permissions = session.contacts("assignment.permissionsChanged")
    val authorityChanged = session.contacts("assignment.authorityChanged")
    val gone = session.contacts("assignment.contactGone")
    val changed = session.contacts("assignment.changedElsewhere")
    // The refusal's code says which of our sentences applies; a moved contact is read again.
    fun refusal(fallback: String): (Exception) -> String = { error ->
        val code = error.refusalCode
        val status = error.refusalStatus
        if (status == 409 || status == 404) actions.refresh()
        when {
            code == "CONTACT_FORBIDDEN" || status == 403 -> permissions
            code == "CRM_AUTHORITY_CHANGED" || code == "CRM_UNAVAILABLE" -> authorityChanged
            code == "CONTACT_MERGED" || status == 404 -> gone
            status == 409 -> changed
            else -> fallback
        }
    }
    val unlinkFailure = session.contacts("assignment.unlinkFailed")
    val idle = actions.busy == null
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    // Creation and assignment have independent receipts. A failed second step must
    // never put the person back into a form that creates a second record.
    created?.target?.let { target ->
        if (idle && actions.error == null) PageNote(saveFailure)
        PageButton(session.copy("Try again"), idle) {
            actions.submitRecovering("assign", refusal(saveFailure)) { assign(target) }
        }
        return
    }
    if (current != null) PageButton(session.contacts("assignment.unlink"), idle) {
        actions.submitRecovering("assign", refusal(unlinkFailure)) { assign(null) }
    }
    val grant = LocalGrantRevision.current
    val catalog = readPageWithPolicy(Triple(team, provider, grant), actions.version, clearOnAccessLoss = true) {
        session.get("$CLIENTS_API/crm-profiles/" + segment(provider) + "/" + segment(team) + "/catalog")
            .also { require(it.text("provider") == provider && it.text("teamId") == team) }
    }
    ClientsRead(session, catalog, actions, failure) { data ->
        val objects = data.obj("mapping").obj("objects")
        var kind by remember { mutableStateOf("person") }
        var search by remember { mutableStateOf(ContactSearch()) }
        var creating by remember { mutableStateOf(false) }
        val location = objects.text("location")
        val kinds = listOf("person", "business") + listOfNotNull("location".takeIf { location.isNotBlank() })
        val active = if (kind in kinds) kind else "person"
        val objectId = objects.text(active).ifBlank {
            if (active == "person" && provider == "deepcrm") data.rows("objects")
                .firstOrNull { it.text("key") == authority.text("objectType") }?.id.orEmpty() else ""
        }
        val family = when (active) {
            "person" -> "contacts"
            "business" -> "businesses"
            else -> "objects"
        }
        val scope = ClientsRecordScope(family, provider, team, if (active == "location") location else "")
        if (creating) {
            PageButton(session.copy("Back"), idle) { creating = false }
            RecordEditor(session, actions, scope, null, initialName = search.query.orEmpty(),
                draftContext = "assignment/" + identity.id, afterSaveFailure = saveFailure) { id, type ->
                val target = AssignmentTarget(active, provider, type, id)
                recovery.created(contact.id, identity.id, target, contact.optInt("revision"), previous)
                assign(target)
            }
            return@ClientsRead
        }
        ClientsPicker(session.contacts("assignment.assign"), active, kinds.map {
            it to session.inbox("crm.assignment.$it")
        }) { if (idle) kind = it }
        ClientsField(session.inbox("crm.assignment.$active"), search.text) { search = search.edit(it) }
        PageButton(session.copy("Search"), idle) { search = search.submit() }
        val query = search.query ?: return@ClientsRead
        if (query.isNotEmpty()) {
            val label = when (active) {
                "person" -> "newPerson"
                "business" -> "newBusiness"
                else -> "newLocation"
            }
            PageButton(session.inbox("crm.assignment.$label", "name" to query), idle) { creating = true }
        }
        if (query.isEmpty() && active == "person") contact.rows("suggestions")
            .filter { it.text("kind") == "link" && it.optJSONObject("record") != null }.forEach { suggestion ->
                val record = suggestion.obj("record")
                val target = assignmentTarget("person", record, authority, team, objectId)
                PageButton(session.contacts("assignment.suggested") + " · " + record.clientsLabel(),
                    idle && target != null) {
                    if (target != null) actions.submitRecovering("assign", refusal(saveFailure)) { assign(target) }
                }
            }
        if (query.isEmpty()) return@ClientsRead
        key(active, query, objectId, grant) {
            var earlier by remember { mutableStateOf(emptyList<JSONObject>()) }
            var cursor by remember { mutableStateOf("") }
            val page = readPageWithPolicy(cursor, actions.version, clearOnAccessLoss = true) {
                val path = if (active == "person") "$CLIENTS_API/customers" else "$CLIENTS_API/crm-records/$family"
                session.get(clientsQuery(path, "teamId" to team, "query" to query, "cursor" to cursor,
                    "limit" to if (active == "person") "" else "10", "objectId" to scope.objectId)).requireContactDirectory()
            }
            ClientsRead(session, page, actions,
                session.contacts("assignment.searchFailed")) { result ->
                val rows = earlier + result.rows("records")
                if (rows.isEmpty()) PageNote(session.inbox("crm.assignment.noResults"))
                rows.forEach { row ->
                    val target = assignmentTarget(active, row, authority, team, objectId)
                    PageButton(row.clientsLabel(), idle && target != null) {
                        if (target != null) actions.submitRecovering("assign", refusal(saveFailure)) { assign(target) }
                    }
                }
                val next = result.text("nextCursor")
                if (next.isNotBlank() && next != cursor) {
                    val more = when (active) {
                        "person" -> "morePeople"
                        "business" -> "moreBusinesses"
                        else -> "moreLocations"
                    }
                    PageButton(session.inbox("crm.assignment.$more"), idle && !page.loading) {
                        earlier = rows
                        cursor = next
                    }
                }
            }
        }
    }
}
