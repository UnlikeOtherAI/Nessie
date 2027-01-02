package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal fun PageSession.contacts(key: String, vararg args: Pair<String, Any?>) =
    copy.text("ClientsContacts", key, *args)

internal fun contactPath(id: String) = "/comms/customers/" + segment(id)
internal fun contactApi(id: String) = "$CLIENTS_API/contacts/" + segment(id)

// CRM person keys can carry the provider's workspace ID. Only resolve it through the selected team's authority.
internal fun matchesRecordTeam(
    team: String, provider: String, keyTeam: String,
    authorityTeam: String?, authorityProvider: String?, externalTeam: String?,
): Boolean {
    if (team.isBlank() || provider.isBlank() || keyTeam.isBlank()) return false
    if (authorityTeam != team || authorityProvider != provider) return false
    return keyTeam == team || keyTeam == externalTeam
}

internal fun PageSession.contactRecordPath(key: JSONObject, authority: JSONObject?): String? {
    val provider = segment(key.text("provider"))
    val record = segment(key.text("recordId"))
    val team = segment(route.team)
    if (listOf(provider, record, team).any { it.isEmpty() }) return null
    if (!matchesRecordTeam(route.team, key.text("provider"), key.text("teamId"), authority?.text("teamId"),
            authority?.text("provider"), authority?.text("externalTeamId"))) return null
    return "/comms/customers/$provider/$team/$record"
}

@Composable
internal fun ContactsPage(session: PageSession) {
    val parts = session.uri.pathSegments
    if (parts.size == 5 && parts[0] == "comms") {
        RecordsPage(session)
        return
    }
    val actions = rememberActions()
    val view = session.clientsParam("view")
    val title = when {
        parts.getOrNull(1) == "clients-contacts" -> "add.title"
        parts.getOrNull(1) == "clients-list" -> "lists.new.title"
        parts.size == 3 -> "contact.title"
        view == "unlinked" -> "unlinked.title"
        view == "suggestions" -> "suggestions.title"
        else -> "contacts.title"
    }
    ClientsScreen(session, session.contacts(title), actions) {
        if (!session.clientsTeamMatches()) {
            PageNote(session.contacts("contacts.unavailable"))
        } else when {
            parts.getOrNull(1) == "clients-contacts" -> ContactImport(session, actions)
            parts.getOrNull(1) == "clients-list" -> ContactListEditor(session, actions)
            parts.size == 3 && segment(parts[2]).isNotEmpty() -> ContactPerson(session, actions, parts[2])
            parts.size == 2 -> ContactDirectory(session, actions)
            else -> PageNote(session.contacts("contacts.unavailable"))
        }
    }
}

private data class ContactDirectoryData(
    val page: JSONObject,
    val lists: List<JSONObject>,
    val endpoints: List<JSONObject>,
    val stages: List<JSONObject>,
    val authority: JSONObject?,
    val extras: DirectoryExtras,
)

@Composable
private fun ContactDirectory(session: PageSession, actions: PageActions) {
    val view = session.clientsParam("view").takeIf { it in listOf("unlinked", "suggestions") } ?: "people"
    val list = session.clientsParam("list").takeIf { view == "people" }.orEmpty()
    val page = (session.clientsParam("page").toIntOrNull() ?: 0).coerceAtLeast(0)
    val limit = session.clientsParam("limit").takeIf { it in listOf("10", "25", "50", "100") } ?: "25"
    val query = session.clientsParam("q")
    var draft by remember(query) { mutableStateOf(query) }
    val read = readPageWithPolicy(session.route.owner to session.route.address, actions.version, clearOnAccessLoss = true) {
        coroutineScope {
            val needChannels = list.isEmpty() && view != "suggestions"
            val needStages = list.isEmpty() && view == "people"
            val path = if (view == "suggestions") {
                clientsQuery("$CLIENTS_API/contact-suggestions", "teamId" to session.route.team, "limit" to limit,
                    "status" to if (session.clientsParam("status") == "dismissed") "dismissed" else "open",
                    "page" to (page + 1).toString())
            } else {
                clientsQuery("$CLIENTS_API/contacts", "teamId" to (if (list.isEmpty()) session.route.team else ""), "listId" to list,
                    "view" to view, "q" to query, "endpointId" to session.clientsParam("endpoint"),
                    "stage" to session.clientsParam("stage"), "sort" to session.clientsParam("sort"),
                    "limit" to limit, "cursor" to session.clientsParam("cursor"),
                    "direction" to session.clientsParam("direction"))
            }
            val authoritiesJob = async { session.get("$CLIENTS_API/crm-authorities") }
            val listsJob = async { session.get("$CLIENTS_API/contact-lists").rows("lists") }
            val channelsJob: Deferred<JSONObject>? = if (needChannels) async { session.get("$CLIENTS_API/endpoints") } else null
            val stagesJob: Deferred<List<JSONObject>>? = if (needStages) async {
                session.get(clientsQuery("$CLIENTS_API/overview/stages", "teamId" to session.route.team)).rows("stages")
            } else null
            val directoryJob = async { session.get(path) }
            val authorities = authoritiesJob.await()
            val authority = authorities.rows("authorities").firstOrNull { it.text("teamId") == session.route.team }
            val lists = listsJob.await()
            val channels = channelsJob?.await() ?: JSONObject()
            val endpoints = channels.rows("endpoints").filter { it.text("teamId") == session.route.team }
            val stages = if (authority != null) stagesJob?.await() ?: emptyList() else emptyList()
            val directory = directoryJob.await()
            val extras = session.directoryExtras(authorities, authority, channels, directory, view, list, query)
            ContactDirectoryData(directory, lists, endpoints, stages, authority, extras)
        }
    }
    // Revalidate the submitted query even while a different search is being typed.
    if (!read.accessLost) RefreshVisiblePage(session, busy = read.loading || actions.busy != null,
        interval = 15_000L, refresh = actions::refresh)
    fun filter(key: String, value: String) =
        session.clientsUpdate(key to value, "page" to "", "cursor" to "", "direction" to "")
    ClientsRead(session, read, actions, session.contacts("contacts.unavailable")) { data ->
        val menus = listOf("people" to "contacts.title", "unlinked" to "unlinked.title",
            "suggestions" to "suggestions.title").map { (key, title) -> key to session.contacts(title) }
        ClientsPicker(session.contacts("contacts.title"), list.ifEmpty { view },
            menus + data.lists.map {
                val name = it.clientsLabel()
                it.id to session.contacts("add.countedChoice", "name" to name, "count" to it.optInt("count"))
            }) { selected ->
            session.open(if (selected in menus.map { it.first }) clientsQuery("/comms/customers", "view" to selected)
                else clientsQuery("/comms/customers", "list" to selected))
        }
        if (list.isEmpty() && view != "suggestions") {
            ClientsField(session.contacts("contacts.search"), draft) { draft = it }
            PageButton(session.contacts("contacts.search"), draft.trim() != query) { filter("q", draft.trim()) }
            if (data.stages.isNotEmpty()) ClientsPicker(session.contacts("lifecycle.all"),
                session.clientsParam("stage"), listOf("" to session.contacts("lifecycle.all")) +
                    data.stages.map { it.text("key") to it.clientsLabel() }) { filter("stage", it) }
            if (data.endpoints.isNotEmpty()) ClientsPicker(session.contacts("contacts.columns.channels"),
                session.clientsParam("endpoint"), listOf("" to session.contacts("contacts.columns.channels")) +
                    data.endpoints.map { it.id to it.clientsLabel() }) { filter("endpoint", it) }
        }
        if (view == "suggestions") {
            val status = session.clientsParam("status").ifEmpty { "open" }
            ClientsPicker(session.contacts("suggestions.tabs.label"), status,
                listOf("open" to session.contacts("suggestions.tabs.open"),
                    "dismissed" to session.contacts("suggestions.tabs.dismissed"))) { filter("status", it) }
        }
        if (view != "suggestions") {
            ClientsLink(session.contacts("lists.new.title")) { session.open("/compose/clients-list") }
            data.authority?.let {
                ClientsLink(session.contacts("add.title")) {
                    session.open(clientsQuery("/compose/clients-contacts", "list" to list))
                }
                val importId = session.clientsParam("importId")
                if (segment(importId).isNotEmpty()) ClientsLink(session.contacts("import.resume")) {
                    session.open(clientsQuery("/compose/clients-contacts", "list" to list, "importId" to importId))
                }
                ClientsLink(session.contacts("fields.title")) { session.open("/comms/fields/contacts") }
                if (data.extras.personObject.isNotEmpty()) ClientsLink(session.contacts("recordLifecycle.deleted")) {
                    session.open("/comms/objects/" + segment(it.text("provider")) + "/" + segment(session.route.team) +
                        "/" + segment(data.extras.personObject) + "?state=deleted")
                }
            }
        }
        if (list.isNotEmpty() && data.lists.any { it.id == list }) {
            ClientsLink(session.contacts("lists.rename.label")) {
                session.open(clientsQuery("/compose/clients-list", "edit" to list))
            }
            ClientsLink(session.contacts("lists.delete.action")) {
                session.open(clientsQuery("/compose/clients-list", "delete" to list))
            }
            ClientsLink(session.contacts("newsletter.door.sendToList")) {
                session.open(clientsQuery("/comms/newsletter", "new" to "1", "list" to list))
            }
            ClientsLink(session.contacts("outreach.doorways.messageList")) {
                session.open(clientsQuery("/comms/outreach", "new" to "1", "list" to list))
            }
            ClientsLink(session.contacts("newsletter.door.signupForm")) {
                session.open(clientsQuery("/comms/newsletter", "tab" to "forms", "newForm" to "1", "list" to list))
            }
        }
        val rows = data.page.rows("rows")
        if (data.extras.preview.isNotEmpty()) {
            NessieSectionHeader(session.contacts("unlinked.title"))
            PageNote(session.contacts("unlinked.description"))
            data.extras.preview.forEach { row ->
                ContactDirectoryRow(session, actions, row, data.lists, list, data.authority, data.extras)
            }
            if (data.extras.previewTotal > data.extras.preview.size) {
                ClientsLink(session.contacts("unlinked.showAll", "count" to data.extras.previewTotal)) {
                    session.open(clientsQuery("/comms/customers", "view" to "unlinked", "q" to query,
                        "endpoint" to session.clientsParam("endpoint")))
                }
            }
            NessieSectionHeader(session.contacts("unlinked.inCrm"))
        }
        if (rows.isEmpty()) {
            if (view == "suggestions") PageNote(session.contacts("suggestions.empty"))
            else ContactsEmpty(session, view, list, data.lists, data.authority != null, data.extras)
        }
        rows.forEach { row ->
            if (view == "suggestions") ContactSuggestion(session, actions, row)
            else ContactDirectoryRow(session, actions, row, data.lists, list, data.authority, data.extras)
        }
        ContactPager(session, data.page, view, page)
        ClientsPicker(session.contacts("common.pagination.itemsPerPage"), limit, listOf("10", "25", "50", "100")
            .map { it to it }) { filter("limit", it) }
    }
}

@Composable
private fun ContactDirectoryRow(
    session: PageSession,
    actions: PageActions,
    row: JSONObject,
    lists: List<JSONObject>,
    list: String,
    authority: JSONObject?,
    extras: DirectoryExtras,
) {
    val record = row.optJSONObject("record")
    val recordKey = record?.optJSONObject("key") ?: row.obj("recordLink").obj("key")
    if (row.text("kind") == "missing") {
        PageNote(session.contacts("contacts.unavailable"))
        return
    }
    val person = session.contactRecordPath(recordKey, authority)
    val target = person ?: row.id.takeIf { record == null && segment(it).isNotBlank() }?.let(::contactPath)
    if (target == null) {
        NessieListRow(record?.clientsLabel() ?: row.clientsLabel(), subtitle = session.contacts("contacts.unavailable"))
        return
    }
    val details = listOf(row.text("email"), row.text("phone"), row.text("lifecycle")) +
        record?.cardStrings("emails").orEmpty() + record?.cardStrings("phones").orEmpty()
    val reached = details.filter(String::isNotBlank).distinct().joinToString(" · ")
    val forms = row.cardStrings("forms").joinToString()
    val through = if (forms.isEmpty()) "" else session.contacts("lists.cameThrough", "forms" to forms)
    val detail = listOf(contactChannels(session, row), reached, through)
        .filter(String::isNotEmpty).joinToString("\n")
    ContactPersonRow(session, record?.clientsLabel() ?: row.clientsLabel(), row.text("pictureUrl"), detail,
        row.rows("channels").firstOrNull()?.text("provider")) {
        session.open(target)
    }
    val unlinked = authority != null && list.isEmpty() && record == null && row.text("kind") == "contact" &&
        recordKey.text("recordId").isEmpty()
    if (unlinked) UnlinkedAnswers(session, row, extras.suggested[row.id])
    val openCount = row.optInt("openConversations")
    if (openCount > 0 && row.id.isNotEmpty()) {
        ClientsLink(session.contacts("contacts.openConversations", "count" to openCount)) {
            session.open(clientsQuery("/comms/inbox", "view" to "all", "contact" to row.id))
        }
    }
    val recordId = recordKey.text("recordId")
    fun membership(id: String, add: Boolean) {
        actions.submit(id, session.contacts("contacts.unavailable")) {
            session.clientsWrite("$CLIENTS_API/contact-lists/" + segment(id) + "/members",
                if (add) "POST" else "DELETE", clientsBody("recordIds" to JSONArray(listOf(recordId))))
            actions.refresh()
        }
    }
    if (person != null && recordId.isNotEmpty()) {
        if (list.isNotEmpty()) {
            PageButton(session.contacts("lists.remove"), actions.busy == null) { membership(list, false) }
        } else {
            AddToList(session, actions, lists, record?.clientsLabel() ?: row.clientsLabel(), recordId)
        }
    }
}

@Composable
private fun ContactPager(session: PageSession, data: JSONObject, view: String, page: Int) {
    val metadata = data.optJSONObject("meta") ?: data
    val next = metadata.text("nextCursor")
    val previous = metadata.text("prevCursor")
    val pages = data.optInt("pageCount")
    val trail = session.uri.getQueryParameters("trail")
    val cursor = session.clientsParam("cursor")
    fun navigate(number: Int, target: String, direction: String, history: List<String>) {
        val uri = session.uri.buildUpon().clearQuery()
        session.uri.queryParameterNames.filterNot { it in setOf("page", "cursor", "direction", "trail") }.forEach {
            uri.appendQueryParameter(it, session.clientsParam(it))
        }
        if (number > 0) uri.appendQueryParameter("page", number.toString())
        if (target.isNotEmpty()) uri.appendQueryParameter("cursor", target)
        if (direction.isNotEmpty()) uri.appendQueryParameter("direction", direction)
        history.forEach { uri.appendQueryParameter("trail", it) }
        session.open(uri.build().toString())
    }
    if (page > 0) PageButton(session.copy.text("ClientsWork", "common.pagination.previous")) {
        when {
            view == "suggestions" -> navigate(page - 1, "", "", emptyList())
            previous.isNotEmpty() -> navigate(page - 1, previous, "backward", emptyList())
            else -> navigate(page - 1, trail.lastOrNull().orEmpty(), "", trail.dropLast(1))
        }
    }
    if (next.isNotEmpty() || (view == "suggestions" && page + 1 < pages)) {
        PageButton(session.copy.text("ClientsWork", "common.pagination.next")) {
            navigate(page + 1, next, "", if (cursor.isEmpty()) trail else trail + cursor)
        }
    }
}

@Composable
private fun ContactListEditor(session: PageSession, actions: PageActions) {
    val delete = session.clientsParam("delete")
    val edit = session.clientsParam("edit")
    val id = delete.ifEmpty { edit }
    val read = readPage(session.route.owner to id, actions.version) {
        session.get("$CLIENTS_API/contact-lists").rows("lists")
    }
    ClientsRead(session, read, actions, session.contacts("contacts.unavailable")) { lists ->
        val list = lists.find { it.id == id }
        if (id.isNotEmpty() && (list == null || segment(id).isEmpty())) {
            PageNote(session.contacts("contacts.unavailable"))
        } else {

            var name by remember(id) { mutableStateOf(list?.clientsLabel().orEmpty()) }
            var confirm by remember(id) { mutableStateOf(false) }
            val trimmed = name.trim()
            val duplicate = lists.any { it.id != id && it.text("name").equals(trimmed, ignoreCase = true) }
            fun compose(key: String, vararg args: Pair<String, Any?>) =
                session.copy.text("ClientsCompose", key, *args)
            val label = when {
                delete.isNotEmpty() -> compose("lists.delete.confirm")
                edit.isNotEmpty() -> session.contacts("lists.rename.label")
                else -> compose("lists.new.submit")
            }
            fun save() {
                val failure = if (delete.isNotEmpty()) "lists.delete.failed" else "lists.new.failed"
                actions.submit("list", compose(failure)) {
                    val base = "$CLIENTS_API/contact-lists"
                    val path = if (id.isEmpty()) base else "$base/" + segment(id)
                    val saved = when {
                        delete.isNotEmpty() -> session.clientsWrite(path, "DELETE", clientsBody("delete" to true))
                        edit.isNotEmpty() -> session.clientsWrite(path, "PATCH", clientsBody("name" to trimmed))
                        else -> session.post(path, clientsBody("name" to trimmed))
                    }
                    if (delete.isNotEmpty()) session.emit("confirm")
                    else {
                        val savedId = saved.id.ifEmpty { id }
                        require(segment(savedId).isNotEmpty())
                        session.open(clientsQuery("/comms/customers", "list" to savedId, "view" to "people"))
                    }
                }
            }
            if (delete.isNotEmpty()) {
                PageNote(list?.clientsLabel().orEmpty())
                PageNote(compose("lists.delete.body"))
                PageButton(label, actions.busy == null) { confirm = true }
                NessieConfirm(confirm, label, label, session.copy("Cancel"), onConfirm = ::save,
                    onDismiss = { confirm = false }, message = list?.clientsLabel())
            } else {
                ClientsField(compose("lists.new.name"), name) { name = it }
                if (edit.isEmpty()) PageNote(compose("lists.new.lead"))
                if (duplicate) PageNote(compose("lists.new.taken").replace("%@", trimmed))
                PageButton(label, actions.busy == null && trimmed.isNotEmpty() && trimmed.length <= 120 && !duplicate,
                    onClick = ::save)
            }
        }
    }
}

/** Where a person reaches the team: one name per network. A CRM person nobody has written as yet has none. */
private fun contactChannels(session: PageSession, row: JSONObject): String {
    val providers = row.rows("channels").map { it.text("provider") }.filter(String::isNotEmpty).distinct()
    if (providers.isEmpty()) return session.contacts("contacts.noChannels")
    return providers.joinToString { session.contacts("providers.$it") }
}

@Composable
private fun ContactPersonRow(
    session: PageSession, name: String, path: String, detail: String, provider: String?, onClick: () -> Unit,
) {
    val face = rememberCustomerFace(rememberPictures(session), path)
    NessieListRow(name, subtitle = detail, subtitleLines = 4,
        leading = NessieRowLeading.Avatar(name, image = face, mark = provider?.let(::commsProviderMark)),
        accessory = NessieRowAccessory.Chevron, onClick = onClick)
}
