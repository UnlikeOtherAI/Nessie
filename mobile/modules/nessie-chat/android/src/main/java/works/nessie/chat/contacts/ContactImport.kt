package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

@Composable
internal fun ContactImport(session: PageSession, actions: PageActions) {
    val version = session.clientsParam("importId")
    val read = readPage(session.route.owner to version, actions.version) {
        val authorities = session.get("$CLIENTS_API/crm-authorities")
        val authority = authorities.rows("authorities").firstOrNull { it.text("teamId") == session.route.team }
        val allowed = authorities.rows("teams").any { it.id == session.route.team && it.optBoolean("canConfigure") }
        Triple(authority, allowed, if (authority == null) emptyList() else
            session.get("$CLIENTS_API/contact-lists").rows("lists"))
    }
    ClientsRead(session, read, actions, session.contacts("contacts.loadFailed")) { (authority, canConfigure, lists) ->
        if (authority == null) {
            PageNote(session.records("create.noCrm"))
            if (canConfigure) ClientsLink(session.records("create.configure")) { session.open("/admin/apps/deep-crm") }
        } else if (version.isEmpty()) {
            ContactImportSources(session, actions, authority)
        } else if (segment(version).isNotEmpty()) {
            ContactImportBatch(session, actions, version, lists, authority)
        }
    }
}

@Composable
internal fun ContactCreateRecord(
    session: PageSession, actions: PageActions, authority: JSONObject, contact: JSONObject?,
    listId: String, close: () -> Unit,
) {
    val scope = ClientsRecordScope("contacts", authority.text("provider"), session.route.team, "")
    if (authority.text("teamId") != scope.team || segment(scope.provider).isEmpty()) return
    var destination by remember(listId) { mutableStateOf(ImportList(listId)) }
    val lists = readPage(session.route.owner to "contact-editor-lists", actions.version) {
        if (contact == null) session.get("$CLIENTS_API/contact-lists").rows("lists") else emptyList()
    }
    if (contact == null) ClientsRead(session, lists, actions, session.contacts("contacts.loadFailed")) {
        ImportListChooser(session, it, destination) { next -> destination = next }
    }
    var created by remember { mutableStateOf<Pair<String, String>?>(null) }
    suspend fun finish(id: String, objectId: String) {
        if (contact != null) {
            for (index in 0 until 50) {
                val response = session.get(contactApi(contact.id))
                if (response.text("status") == "merged") break
                val current = response.obj("contact")
                require(current.text("teamId") == scope.team)
                val item = current.rows("identities").firstOrNull { it.isNull("assignment") } ?: break
                session.clientsWrite(contactApi(current.id) + "/identities/" + segment(item.id) + "/assignment", "PUT",
                    clientsBody("requestId" to UUID.randomUUID().toString(),
                        "expectedRevision" to current.optInt("revision"),
                        "expectedTarget" to JSONObject.NULL, "target" to clientsBody("kind" to "person",
                            "provider" to scope.provider, "objectId" to objectId, "recordId" to id)))
            }
        }
        val listed = if (destination.ready) session.resolveList(destination) { destination = it } else ""
        if (listed.isNotEmpty()) {
            session.post("$CLIENTS_API/contact-lists/" + segment(listed) + "/members",
                clientsBody("recordIds" to JSONArray(listOf(id))))
        }
        close()
        session.open("/comms/customers/" + scope.identity + "/" + segment(id))
    }
    val pending = created
    val name = contact?.clientsLabel().orEmpty()
    if (pending == null) RecordEditor(session, actions, scope, null, name) { id, objectId ->
        created = id to objectId
        finish(id, objectId)
    }
    else PageButton(session.contacts("contacts.retry"), actions.busy == null) {
        actions.submitRecovering("finish-person",
            { session.listFailure(it) ?: session.contacts("contacts.unavailable") }) {
            finish(pending.first, pending.second)
        }
    }
}
