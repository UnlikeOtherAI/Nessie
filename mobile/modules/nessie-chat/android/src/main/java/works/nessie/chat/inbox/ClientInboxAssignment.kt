package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** "Whose is this?": choose the record a suggestion attaches to. The choose-mode half of iOS's
 *  ClientsInboxAssignment — search people and businesses, or pick the contact's own link and the
 *  suggestion's company. Creating new records stays on the contact assignment screen. */
@Composable
internal fun InboxSuggestionTargets(
    session: PageSession, suggestion: JSONObject, contact: JSONObject?,
    onChoose: (JSONObject) -> Unit, onClose: () -> Unit,
) {
    val team = contact?.text("teamId").orEmpty()
    var search by remember { mutableStateOf("") }
    var provider by remember { mutableStateOf("") }
    var personObject by remember { mutableStateOf("") }
    var businessObject by remember { mutableStateOf("") }
    var ready by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var rows by remember { mutableStateOf<List<Pair<String, JSONObject>>>(emptyList()) }
    // Each kind whose search has a next page, with that page's cursor.
    var more by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    val actions = rememberActions()
    val request = remember { java.util.UUID.randomUUID().toString() }

    suspend fun page(kind: String, query: String, cursor: String): Pair<List<Pair<String, JSONObject>>, String?> {
        if (kind == "person") {
            val found = session.get(clientsQuery("/api/v1/comms/customers",
                mapOf("query" to query, "teamId" to team, "cursor" to cursor)))
            return found.rows("records").map { record ->
                record.text("displayName") to JSONObject()
                    .put("kind", "person").put("provider", record.obj("key").text("provider"))
                    .put("recordId", record.obj("key").text("recordId")).put("objectId", personObject)
            } to found.text("nextCursor").takeIf(String::isNotEmpty)
        }
        val found = session.get(clientsQuery("/api/v1/comms/crm-records/businesses",
            mapOf("query" to query, "teamId" to team, "limit" to "10", "cursor" to cursor)))
        return found.rows("records").map { record ->
            record.text("displayName") to JSONObject()
                .put("kind", "business").put("provider", record.text("provider"))
                .put("objectId", record.text("objectId")).put("recordId", record.id)
        } to found.text("nextCursor").takeIf(String::isNotEmpty)
    }

    NessieSheet(title = session.inbox("crmSuggestions.someoneElse"), isPresented = true, onClose = onClose) {
        NessieText(suggestion.text("displayName"))
        NessieSearchField(search, { search = it }, placeholder = session.inbox("crm.assignment.search"))
        if (!ready && error == null) NessieSpinner(label = session.copy("Loading…"))
        (error ?: actions.error)?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (ready && search.isNotEmpty() && rows.isEmpty()) {
            NessieText(session.inbox("crm.assignment.noResults"), role = NessieTextRole.Caption)
        }
        rows.forEach { (name, target) ->
            NessieListRow(name, subtitle = session.inbox("crm.assignment." + target.text("kind")),
                accessory = NessieRowAccessory.Chevron, onClick = { onChoose(target) })
        }
        more.forEach { (kind, cursor) ->
            val label = if (kind == "person") "crm.assignment.morePeople" else "crm.assignment.moreBusinesses"
            PageButton(session.inbox(label), actions.busy == null) {
                val query = search.trim()
                actions.submit("more", session.inbox("tickets.retry")) {
                    val next = page(kind, query, cursor)
                    // Someone who typed on is looking at another search by now.
                    if (session.active() && search.trim() == query) {
                        rows = rows + next.first
                        more = next.second?.let { more + (kind to it) } ?: (more - kind)
                    }
                }
            }
        }
    }

    LaunchedEffect(request) {
        try {
            val authorities = session.get("/api/v1/comms/crm-authorities")
            val authority = authorities.rows("authorities").firstOrNull { it.text("teamId") == team }
                ?: throw PageFailure("CRM_AUTHORITY_MISSING")
            provider = authority.text("provider")
            val catalog = session.get("/api/v1/comms/crm-profiles/${segment(provider)}/${segment(team)}/catalog")
            personObject = catalog.obj("mapping").obj("objects").text("person")
            businessObject = catalog.obj("mapping").obj("objects").text("business")
            ready = true
        } catch (failure: PageFailure) {
            if (session.active()) error = session.inbox("crm.assignment.crmFailed")
        }
    }
    LaunchedEffect(ready, search) {
        if (!ready) return@LaunchedEffect
        delay(250)
        val found = mutableListOf<Pair<String, JSONObject>>()
        val cursors = mutableMapOf<String, String>()
        val query = search.trim()
        try {
            if (query.isEmpty()) {
                val link = contact?.optJSONObject("recordLink")
                if (link != null && link.text("status") == "ready" &&
                    link.obj("key").text("provider") == provider && personObject.isNotEmpty()) {
                    found.add(link.obj("record").text("displayName") to JSONObject()
                        .put("kind", "person").put("provider", provider)
                        .put("objectId", personObject).put("recordId", link.obj("key").text("recordId")))
                }
                val businessId = suggestion.text("businessRecordId")
                if (businessObject.isNotEmpty() && businessId.isNotEmpty()) {
                    found.add(suggestion.text("companyName") to JSONObject()
                        .put("kind", "business").put("provider", provider)
                        .put("objectId", businessObject).put("recordId", businessId))
                }
            } else {
                if (personObject.isNotEmpty()) {
                    val first = page("person", query, "")
                    found.addAll(first.first)
                    first.second?.let { cursors["person"] = it }
                }
                if (businessObject.isNotEmpty()) {
                    val first = page("business", query, "")
                    found.addAll(first.first)
                    first.second?.let { cursors["business"] = it }
                }
            }
            if (session.active()) {
                rows = found
                more = cursors
                error = null
            }
        } catch (failure: PageFailure) {
            if (session.active()) error = session.inbox("tickets.retry")
        }
    }
}
