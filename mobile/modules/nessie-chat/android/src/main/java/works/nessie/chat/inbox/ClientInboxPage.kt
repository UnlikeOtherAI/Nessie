package works.nessie.chat

import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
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

internal fun inboxOrder(requested: String?, saved: String?): String =
    requested?.takeIf { it in orders } ?: saved?.takeIf { it in orders } ?: "waiting"

@Composable
internal fun InboxChoice(label: String, entries: List<Pair<String, () -> Unit>>) {
    NessieMenu(listOf(entries.map { (name, action) -> NessieMenuItem(title = name, onClick = action) }), label) {
        NessieListRow(label, accessory = NessieRowAccessory.Chevron)
    }
}

@Composable
private fun InboxQueue(session: PageSession, actions: PageActions) {
    val query = session.clientsQueryValues()
    val state = query["state"].takeIf { it in states } ?: "open"
    val view = query["view"].takeIf { it in views } ?: "all"
    val context = LocalContext.current
    val preferences = remember(context) { context.getSharedPreferences("clients-inbox", Context.MODE_PRIVATE) }
    val orderKey = session.route.preferenceKey("sort")
    var sort by remember(orderKey, query["sort"]) {
        mutableStateOf(inboxOrder(query["sort"], preferences.getString(orderKey, null)))
    }
    var search by remember(query["search"]) { mutableStateOf(query["search"].orEmpty()) }
    val grant = LocalGrantRevision.current
    var depth by remember(query, sort, grant, actions.version) { mutableIntStateOf(1) }
    var activity by remember(query) { mutableIntStateOf(0) }
    val args = mutableMapOf<String, String?>("state" to state.takeUnless { it == "all" }, "view" to view,
        "sort" to sort, "groupBy" to "sender".takeIf { query["lifecycle"] == null },
        "onlyUnreplied" to "true".takeIf { query["unreplied"] == "true" })
    for (key in listOf("endpoint", "assignee", "team", "contact", "search", "stage", "lifecycle")) {
        args[when (key) { "team" -> "teamId"; "endpoint" -> "endpointId"; else -> key }] = query[key]
    }
    val path = clientsQuery(CLIENT_CONVERSATIONS, args)
    // Rebuild the visible window from the head. A stale cursor must not retain a reassigned sender.
    val read = readPageWithPolicy(path to grant, actions.version + activity, clearOnAccessLoss = true) {
        val loaded = linkedMapOf<String, JSONObject>()
        val seen = mutableSetOf<String>()
        var next = ""
        for (page in 1..depth) {
            val result = session.get(if (next.isEmpty()) path else
                clientsQuery(CLIENT_CONVERSATIONS, args + ("cursor" to next)))
            result.rows("conversations").forEach { loaded[it.id] = it }
            next = result.text("nextCursor")
            if (next.isEmpty() || !seen.add(next)) { next = ""; break }
        }
        loaded.values.toList() to next
    }
    if (!read.accessLost) InboxLive(session, path, 15_000L, read.loading || actions.busy != null) { activity++ }
    val endpoints = readPage(CLIENT_ENDPOINTS, actions.version) { session.get(CLIENT_ENDPOINTS) }
    var composing by remember(query) { mutableStateOf(false) }

    val filters = if ("sort" in query) query + ("sort" to sort) else query
    fun filter(key: String, value: String?) = session.open(clientsQuery("/comms/inbox", filters + (key to value)))
    fun label(value: String) = session.inbox(when (value) {
        "all" -> "filters.allStates"
        "open" -> "filters.open"
        else -> "states.$value"
    })
    val accounts = endpoints.value?.rows("endpoints").orEmpty()
    val selected = accounts.firstOrNull { it.id == query["endpoint"] }
    val senders = accounts.filter {
        it.optBoolean("canReply") && it.text("provider") in setOf("email", "sms") &&
            (selected == null || selected.id == it.id)
    }
    val newMessage = NessieBarAction(NessieIconName.Plus, session.inbox("newMessage")) { composing = true }
    ClientsNativeScreen(session, session.inbox("views.label"), actions,
        read, session.inbox("tickets.retry"),
        barActions = if (senders.isNotEmpty() && !composing) listOf(newMessage) else emptyList()) {
        if (composing && senders.isNotEmpty()) {
            InboxNewMessage(session, senders, actions) { composing = false }
            return@ClientsNativeScreen
        }
        NessieSearchField(search, { search = it }, placeholder = session.inbox("search.placeholder"), onSubmit = {
            filter("search", search.trim().ifEmpty { null })
        })
        var expanded by remember { mutableStateOf(false) }
        val summary = listOfNotNull(session.inbox("views.$view"), label(state), session.inbox("sort.$sort"),
            selected?.text("label"), session.inbox("filters.unreplied").takeIf { query["unreplied"] == "true" })
        NessieDisclosure(session.copy("inbox.filters"), expanded, { expanded = it }, detail = summary.joinToString(" · ")) {
            InboxChoice(session.inbox("views.$view"), views.map { item -> session.inbox("views.$item") to { filter("view", item) } })
            InboxChoice(label(state), states.map { item -> label(item) to { filter("state", item.takeUnless { it == "open" }) } })
            InboxChoice(session.inbox("sort.$sort"), orders.map { item ->
                session.inbox("sort.$item") to {
                    sort = item
                    preferences.edit().putString(orderKey, item).apply()
                }
            })
            NessieSwitchRow(session.inbox("filters.unreplied"), query["unreplied"] == "true", onChange = { on ->
                filter("unreplied", "true".takeIf { on })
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
        }
        if (endpoints.failed) NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
        val visible = read.value?.first.orEmpty()
        if (visible.isEmpty() && read.value != null) {
            PageNote(session.inbox(if (endpoints.value != null && accounts.isEmpty()) "queue.noChannels" else "queue.empty"))
            if (endpoints.value != null && accounts.isEmpty()) PageButton(session.inbox("queue.noChannelsAction")) {
                session.open("/comms/accounts")
            }
        }
        visible.forEach { row ->
            val name = row.text("customerLabel").ifBlank { row.text("topic") }
            val unread = row.optInt("unreadCount")
            val time = session.copy.date(row.text("latestMessageAt"))
            val detail = session.inboxQueueDetail(row)
            val spoken = listOfNotNull(name, time, detail,
                session.inbox("queue.unread", "count" to unread).takeIf { unread > 0 })
            NessieListRow(name, subtitle = detail, subtitleLines = 5, meta = time,
                leading = NessieRowLeading.Avatar(name), isEmphasized = unread > 0,
                accessory = if (unread > 0) NessieRowAccessory.Badge(unread) else NessieRowAccessory.Chevron,
                accessibilityLabel = spoken.filter(String::isNotBlank).joinToString(", "),
                onClick = {
                    session.open(clientsQuery("/comms/conversations/" + segment(row.id),
                        filters + ("sender" to row.text("senderIdentityId"))))
                })
        }
        if (read.loading) NessieSpinner(label = session.copy("Loading…"))
        if (read.failed) NessieErrorState(session.inbox("tickets.retry"), onRetry = actions::refresh)
        if (!read.value?.second.isNullOrEmpty()) {
            PageButton(session.inbox("queue.more"), !read.loading) {
                depth++
                activity++
            }
        }
        if (!read.failed) PageButton(session.copy("Refresh"), !read.loading) { actions.refresh() }
    }
}
