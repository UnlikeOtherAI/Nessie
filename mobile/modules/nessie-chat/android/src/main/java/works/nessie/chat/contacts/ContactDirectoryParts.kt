package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** What People shows around its rows: who is not in the CRM yet, and what an empty list can offer. */
internal class DirectoryExtras(
    val preview: List<JSONObject>,
    val previewTotal: Int,
    /** Contact id to the CRM person an open link suggestion names. */
    val suggested: Map<String, JSONObject>,
    val personObject: String,
    val canConfigure: Boolean,
    val canAddChannel: Boolean,
)

internal suspend fun PageSession.directoryExtras(
    authorities: JSONObject, authority: JSONObject?, channels: JSONObject, directory: JSONObject,
    view: String, list: String, query: String,
): DirectoryExtras = coroutineScope {
    val wanted = authority != null && view == "people" && list.isEmpty() && clientsParam("stage").isEmpty()
    val previewJob: Deferred<JSONObject>? = if (wanted) async {
        get(clientsQuery("$CLIENTS_API/contacts", "view" to "unlinked", "limit" to "5",
            "teamId" to route.team, "q" to query, "endpointId" to clientsParam("endpoint")))
    } else null
    // The door to deleted people; without the catalogue there is simply no door.
    val personObjectJob: Deferred<String>? = if (authority != null && view != "suggestions") async {
        try {
            get("$CLIENTS_API/crm-profiles/" + segment(authority.text("provider")) + "/" + segment(route.team) +
                "/catalog").rows("objects").firstOrNull { it.text("key") == "person" }?.id.orEmpty()
        } catch (_: PageFailure) { "" }
    } else null
    val preview = previewJob?.await() ?: JSONObject()
    val shown = preview.rows("rows").filter { it.text("kind") == "contact" }
    val answerable = if (view == "unlinked") directory.rows("rows") else shown
    val suggested = if (answerable.any { it.optBoolean("hasOpenSuggestion") }) {
        get(clientsQuery("$CLIENTS_API/contact-suggestions", "teamId" to route.team, "status" to "open",
            "limit" to "100", "page" to "1")).rows("rows").filter { it.text("kind") == "link" }
            .associate { it.obj("contact").id to it.obj("record") }
    } else emptyMap()
    val personObject = personObjectJob?.await().orEmpty()
    DirectoryExtras(shown, preview.obj("meta").optInt("total", shown.size), suggested, personObject,
        authorities.rows("teams").any { it.id == route.team && it.optBoolean("canConfigure") },
        (channels.optJSONArray("availableMailboxes")?.length() ?: 0) > 0)
}

/** Link and Create person: the two answers to a contact that is not in the CRM yet. */
@Composable
internal fun UnlinkedAnswers(session: PageSession, contact: JSONObject, suggested: JSONObject?) {
    if (suggested != null) {
        val provider = contactsCrmName(suggested.obj("key").text("provider"))
        PageNote(plainWords(session.contacts("unlinked.maybe", "name" to suggested.text("displayName"),
            "provider" to provider)))
    }
    PageButton(session.contacts("unlinked.link")) { session.open(contactPath(contact.id) + "?link=1") }
    PageButton(session.contacts("unlinked.create")) { session.open(contactPath(contact.id) + "?create=person") }
}

/** Putting one person in a list: which list, or a new one named here. */
@Composable
internal fun AddToList(
    session: PageSession, actions: PageActions, lists: List<JSONObject>, name: String, recordId: String,
) {
    var open by remember(recordId) { mutableStateOf(false) }
    var choice by remember(recordId) {
        mutableStateOf(lists.firstOrNull()?.let { ImportList(it.id) } ?: ImportList(isNew = true))
    }
    PageButton(session.contacts("lists.addOne.action"), actions.busy == null) { open = true }
    NessieSheet(title = session.contacts("lists.addOne.title", "name" to name), isPresented = open,
        onClose = { if (actions.busy == null) open = false }) {
        ImportListChooser(session, lists, choice, allowNone = false) { choice = it }
        actions.error?.let { PageNote(it) }
        PageButton(session.contacts("lists.addOne.submit"),
            actions.busy == null && choice.ready && !choice.takesName(lists)) {
            actions.submitRecovering("add-to-list",
                { session.listFailure(it) ?: session.contacts("lists.addOne.failed") }) {
                val id = session.resolveList(choice) { choice = it }
                session.clientsWrite("$CLIENTS_API/contact-lists/" + segment(id) + "/members", "POST",
                    clientsBody("recordIds" to JSONArray(listOf(recordId))))
                open = false
                actions.refresh()
            }
        }
    }
}

/** The one thing to say, and do, where People has no rows. */
@Composable
internal fun ContactsEmpty(
    session: PageSession, view: String, list: String, lists: List<JSONObject>, hasCrm: Boolean,
    extras: DirectoryExtras,
) {
    val add = { session.open(clientsQuery("/compose/clients-contacts", "list" to list)) }
    val narrowed = listOf("q", "endpoint", "stage").any { session.clientsParam(it).isNotEmpty() }
    val open = lists.firstOrNull { it.id == list }
    when {
        list.isNotEmpty() && open == null -> {
            PageNote(session.contacts("lists.gone"))
            ClientsLink(session.contacts("lists.openAll")) { session.open("/comms/customers?view=people") }
        }
        open != null -> {
            PageNote(session.contacts("lists.empty"))
            if (hasCrm) PageButton(session.contacts("lists.addTo", "list" to open.clientsLabel()), onClick = add)
        }
        narrowed -> PageNote(session.contacts(
            if (view == "people" && hasCrm) "contacts.noMatchCrm" else "contacts.noMatch"))
        view == "unlinked" -> PageNote(session.contacts("unlinked.empty"))
        hasCrm -> {
            PageNote(session.contacts("contacts.empty"))
            PageButton(session.contacts("add.title"), onClick = add)
        }
        else -> {
            PageNote(session.contacts("contacts.emptyNoCrm") +
                if (extras.canConfigure) "" else " " + session.contacts("create.askAdmin"))
            if (extras.canConfigure) ClientsLink(session.contacts("create.configure")) {
                session.open("/admin/apps/deep-crm")
            } else if (extras.canAddChannel) ClientsLink(session.contacts("contacts.connectChannel")) {
                session.open("/comms/dashboard")
            }
        }
    }
}
