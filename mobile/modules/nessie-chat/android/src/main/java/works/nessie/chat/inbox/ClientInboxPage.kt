package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal const val CLIENT_CONVERSATIONS = "/api/v1/comms/conversations"
internal const val CLIENT_ENDPOINTS = "/api/v1/comms/endpoints"
internal fun PageSession.inbox(key: String, vararg values: Pair<String, Any?>) =
    copy.text("ClientsInbox", key, *values)

@Composable
internal fun ClientInboxPage(session: PageSession) {
    val parts = session.uri.pathSegments
    val query = session.clientsQueryValues()
    val team = query["team"]
    val actions = rememberActions()
    if (!team.isNullOrEmpty() && team != session.route.team) {
        ClientsNativeScreen(session, session.inbox("views.label"), actions, Read<Unit>(loading = false),
            session.inbox("tickets.retry")) {
            PageButton(session.inbox("views.all")) { session.open("/comms/inbox") }
        }
        return
    }
    val id = if (parts.getOrNull(1) == "conversations") parts.getOrNull(2)?.takeIf { segment(it).isNotEmpty() }
        else null
    if (id != null) ClientInboxReader(session, id, parts.getOrNull(3) == "client", actions)
    else InboxQueue(session, actions)
}

private val states = listOf("open", "all", "needs_reply", "waiting_on_customer", "needs_routing",
    "snoozed", "resolved", "closed_inactivity")
private val views = listOf("all", "mine", "assigned", "unassigned")
private val orders = listOf("waiting", "newest", "oldest")

@Composable
internal fun InboxChoice(label: String, entries: List<Pair<String, () -> Unit>>) {
    NessieMenu(listOf(entries.map { (name, action) -> NessieMenuItem(title = name, onClick = action) }), label) {
        PageNote(label)
    }
}

@Composable
private fun InboxQueue(session: PageSession, actions: PageActions) {
    val query = session.clientsQueryValues()
    val state = query["state"].takeIf { it in states } ?: "open"
    val view = query["view"].takeIf { it in views } ?: "all"
    var sort by remember { mutableStateOf("waiting") }
    var search by remember(query["search"]) { mutableStateOf(query["search"].orEmpty()) }
    val grant = LocalGrantRevision.current
    var cursor by remember(query, sort, grant, actions.version) { mutableStateOf<String?>(null) }
    var previous by remember(query, sort, grant, actions.version) { mutableStateOf<List<JSONObject>>(emptyList()) }
    val args = mutableMapOf<String, String?>("state" to state.takeUnless { it == "all" }, "view" to view,
        "sort" to sort, "groupBy" to "sender".takeIf { query["lifecycle"] == null }, "cursor" to cursor,
        "onlyUnreplied" to "true".takeIf { query["unreplied"] == "true" })
    for (key in listOf("endpoint", "assignee", "team", "contact", "search", "stage", "lifecycle")) {
        args[when (key) { "team" -> "teamId"; "endpoint" -> "endpointId"; else -> key }] = query[key]
    }
    val path = clientsQuery(CLIENT_CONVERSATIONS, args)
    val read = readPage(path to grant, actions.version) { session.get(path) }
    val endpoints = readPage(CLIENT_ENDPOINTS to grant, actions.version) { session.get(CLIENT_ENDPOINTS) }
    var composing by remember(query, grant) { mutableStateOf(false) }

    fun filter(key: String, value: String?) = session.open(clientsQuery("/comms/inbox", query + (key to value)))
    fun label(value: String) = session.inbox(when (value) {
        "all" -> "filters.allStates"
        "open" -> "filters.open"
        else -> "states.$value"
    })

    ClientsNativeScreen(session, session.inbox("views.label"), actions,
        if (previous.isEmpty()) read else Read(value = previous, loading = false), session.inbox("tickets.retry")) {
        val accounts = endpoints.value?.rows("endpoints").orEmpty()
        val selected = accounts.firstOrNull { it.id == query["endpoint"] }
        val senders = accounts.filter {
            it.optBoolean("canReply") && it.text("provider") in setOf("email", "sms") &&
                (selected == null || selected.id == it.id)
        }
        if (composing && senders.isNotEmpty()) {
            InboxNewMessage(session, senders, actions) { composing = false }
            return@ClientsNativeScreen
        }
        if (senders.isNotEmpty()) PageButton(session.inbox("newMessage")) { composing = true }
        NessieTextField(search, { search = it }, session.inbox("search.placeholder"), onSubmit = {
            filter("search", search.trim())
        })
        InboxChoice(session.inbox("views.$view"), views.map { item -> session.inbox("views.$item") to { filter("view", item) } })
        InboxChoice(label(state), states.map { item -> label(item) to { filter("state", item.takeUnless { it == "open" }) } })
        InboxChoice(session.inbox("sort.$sort"), orders.map { item -> session.inbox("sort.$item") to { sort = item } })
        NessieListRow(session.inbox("filters.unreplied"), isSelected = query["unreplied"] == "true", onClick = {
            filter("unreplied", "true".takeUnless { query["unreplied"] == "true" })
        })
        if (accounts.isNotEmpty()) InboxChoice(selected?.text("label") ?: session.inbox("reader.replyAccount"),
            listOf(session.inbox("views.all") to { filter("endpoint", null) }) +
                accounts.map { account -> account.text("label") to { filter("endpoint", account.id) } })
        if (selected?.optBoolean("canSync") == true) {
            PageButton(session.inbox("sync.action"), actions.busy == null) {
                actions.submit("sync", session.inbox("tickets.retry")) {
                    session.post("$CLIENT_ENDPOINTS/${segment(selected.id)}/sync", JSONObject().put("history", false))
                    actions.refresh()
                }
            }
        }
        if (selected != null) PageButton(session.inbox("queue.channelSettings")) {
            session.open("/comms/accounts/" + segment(selected.id))
        }
        if (endpoints.failed) NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
        val current = read.value?.rows("conversations").orEmpty()
        val visible = (previous + current).distinctBy { it.id }
        if (visible.isEmpty() && read.value != null) {
            PageNote(session.inbox(if (endpoints.value != null && accounts.isEmpty()) "queue.noChannels" else "queue.empty"))
            if (endpoints.value != null && accounts.isEmpty()) PageButton(session.inbox("queue.noChannelsAction")) {
                session.open("/comms/accounts")
            }
        }
        visible.forEach { row ->
            NessieListRow(
                row.text("customerLabel").ifEmpty { row.text("topic") },
                subtitle = listOf(row.text("topic"), row.obj("latestMessage").text("preview"),
                    label(row.text("state")), row.text("assignedUserLabel")).filter(String::isNotBlank).joinToString(" · "),
                meta = session.copy.date(row.text("latestMessageAt")),
                accessory = NessieRowAccessory.Chevron,
                onClick = {
                    session.open(clientsQuery("/comms/conversations/" + segment(row.id),
                        query + ("sender" to row.text("senderIdentityId"))))
                },
            )
        }
        if (read.loading) NessieSpinner(label = session.copy("Loading…"))
        if (read.failed) NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
        read.value?.text("nextCursor")?.takeIf { it.isNotEmpty() && it != cursor }?.let { next ->
            PageButton(session.inbox("queue.more"), !read.loading) {
                previous = visible
                cursor = next
            }
        }
        if (!read.failed) PageButton(session.copy("Refresh"), !read.loading) { actions.refresh() }
    }
}
