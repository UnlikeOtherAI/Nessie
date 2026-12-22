package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

internal const val outboxApi = "$clientMarketingApi/outbox"
private val outboxViews = listOf("to_review", "scheduled", "with_agent", "sent", "skipped")

@Composable
internal fun OutboxPage(session: PageSession, id: String, actions: PageActions) {
    fun label(key: String) = outreachCopy(session, key)
    val criteria = listOf("conversationId", "contactId", "lifecycle", "unsent")
        .map { it to session.uri.getQueryParameter(it).orEmpty() }.filter { it.second.isNotEmpty() }
        .let { values -> if (values.contains("unsent" to "true")) values.filter { it.first != "lifecycle" } else values }
    val views = when {
        criteria.contains("unsent" to "true") -> outboxViews.take(3)
        criteria.any { it.first == "lifecycle" } -> outboxViews.dropLast(1)
        else -> outboxViews
    }
    val defaultView = if (criteria.any { it.first in listOf("unsent", "lifecycle") }) "" else "to_review"
    var view by remember { mutableStateOf(session.uri.getQueryParameter("view")?.takeIf { it in views } ?: defaultView) }
    var mine by remember { mutableStateOf(session.uri.getQueryParameter("mine") == "true") }
    var request by remember { mutableStateOf(session.uri.getQueryParameter("request").orEmpty()) }
    var delivery by remember { mutableStateOf(session.uri.getQueryParameter("delivery").orEmpty()) }
    val filters = criteria + listOf("request" to request, "view" to view, "mine" to if (mine) "true" else "",
        "delivery" to if (view == "sent") delivery else "")
    val queuePath = clientMarketingQuery(outboxHome, *filters.toTypedArray())
    if (id.isNotEmpty()) {
        LaunchedEffect(queuePath) {
            if (!OutboxOrder.matches(session.route, queuePath)) {
                try {
                    val queue = session.get(clientMarketingQuery("$outboxApi/items", *filters.toTypedArray()))
                    if (session.active()) OutboxOrder.remember(session.route, queuePath, queue.rows("items").map { it.id })
                } catch (cancelled: kotlinx.coroutines.CancellationException) { throw cancelled }
                catch (_: Exception) { /* The queue remains available from Back. */ }
            }
        }
        key(id) { OutboxReader(session, id, queuePath, actions) }
        return
    }
    var cursor by remember(filters, actions.version) { mutableStateOf("") }
    var earlier by remember(filters, actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    val read = readPage(filters to cursor, actions.version) {
        session.get(clientMarketingQuery("$outboxApi/items", *(filters + ("cursor" to cursor)).toTypedArray()))
    }
    val summary = readPage("outbox-summary" to mine, actions.version) {
        session.get(clientMarketingQuery("$outboxApi/summary", "mine" to if (mine) "true" else ""))
    }
    ClientMarketingScreen(session, label("b.title"), session.copy("Could not load messages."), actions, read) {
        val data = read.value ?: return@ClientMarketingScreen
        val available = views.map { it to label("b.views.$it") }
        ClientMarketingChoice(label("r.table.status"), view,
            if (defaultView.isEmpty()) listOf("" to label("b.sales.all")) + available else available) { view = it }
        NessieSwitchRow(label("mine"), mine, { mine = it })
        val requests = (summary.value?.rows("requests").orEmpty().clientMarketingOptions() +
            data.rows("items").map { it.text("requestId") to it.text("requestTitle") })
            .filter { it.first.isNotEmpty() && it.second.isNotEmpty() }.distinctBy { it.first }
        if (requests.isNotEmpty() || request.isNotEmpty()) {
            val defaults = listOf("" to label("r.recipients.filters.all")) +
                if (request.isNotEmpty() && requests.none { it.first == request })
                    listOf(request to label("b.menu.requests")) else emptyList()
            ClientMarketingChoice(label("b.menu.requests"), request, defaults + requests) { request = it }
        }
        if (view == "sent") ClientMarketingChoice(label("b.tracking.outcome"), delivery,
            listOf("" to label("r.recipients.filters.all")) +
                listOf("bounced", "sent", "failed_address", "failed_temporary", "failed_full", "failed_policy",
                    "failed", "delayed", "delivered", "relayed", "expanded", "delivery_unknown", "loaded", "pending",
                    "off").map {
                        it to label("b.tracking." + when (it) {
                            "bounced" -> "emailBounced"
                            "loaded" -> "imageLoaded"
                            else -> it
                        })
                    }) { delivery = it }
        val rows = (earlier + data.rows("items")).distinctBy { it.id }
        if (rows.isEmpty()) NessieEmptyState(label(when {
            view == "sent" && delivery.isNotEmpty() -> "b.tracking.noMatches"
            mine -> "b.empty.mine"
            criteria.contains("unsent" to "true") -> "b.empty.unsent"
            criteria.any { it.first == "lifecycle" } -> "b.empty.lifecycle"
            else -> "b.empty.$view"
        }))
        for (item in rows) ClientMarketingLink(item.obj("recipient").clientMarketingLabel(),
            item.obj("message").text("subject").ifEmpty { item.obj("message").text("body").take(150) }) {
            OutboxOrder.remember(session.route, queuePath, rows.map { it.id })
            session.open(clientMarketingQuery("$outboxHome/${segment(item.id)}", *filters.toTypedArray()))
        }
        val next = data.text("nextCursor")
        if (next.isNotEmpty() && next != cursor) PageButton(label("b.queue.more")) { earlier = rows; cursor = next }
    }
}
