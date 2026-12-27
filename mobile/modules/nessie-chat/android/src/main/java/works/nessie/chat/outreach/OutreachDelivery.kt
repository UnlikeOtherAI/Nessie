package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** A batch that has gone, is going, or ended without going: how far it got, why it waits, and who got it. */
@Composable
internal fun OutreachDelivery(
    session: PageSession,
    path: String,
    batch: JSONObject,
    senderId: String,
    canResume: Boolean,
    actions: PageActions,
    resume: () -> Unit,
) {
    fun label(key: String) = outreachCopy(session, key)
    val status = batch.text("status")
    val going = status == "sending" || status == "paused"
    val ended = status == "cancelled" || status == "rejected"
    val counts = batch.obj("counts")
    val total = counts.optInt("recipients")
    val started = session.copy.date(batch.text("sentAt"))
    if (started.isNotEmpty()) PageNote(outreachCopy(session,
        if (status == "sent") "r.status.sentOn" else "r.status.startedOn", "when" to started))
    if (going) {
        val line = outreachCopy(session, "r.status.sentSoFar", "sent" to counts.optInt("sent"), "total" to total)
        val settled = listOf("sent", "failed", "unknown", "skipped").sumOf { counts.optInt(it) }
        PageNote(line)
        NessiePageMargin { NessieProgressBar(if (total > 0) settled.toFloat() / total else 0f, line) }
        val paused = batch.obj("paused")
        val reason = paused.text("reason")
        if (status == "paused" && reason.isNotEmpty()) NessiePageMargin {
            NessieNotice(outreachCopy(session, "r.delivery.paused.$reason",
                "when" to session.copy.date(paused.text("until"))), tone = NessieTone.Warning) {
                if (reason == "credits") PageButton(label("r.delivery.topUp")) { session.open("/admin/billing") }
                if (reason == "senderUnavailable" && senderId.isNotEmpty()) {
                    PageButton(label("r.delivery.openChannel")) { session.open("/comms/accounts/${segment(senderId)}") }
                }
                if (canResume && reason in listOf("credits", "authorization")) {
                    PageButton(label("r.delivery.resume"), actions.busy == null, onClick = resume)
                }
            }
        }
        if (batch.optBoolean("cancelRequested")) PageNote(label("r.delivery.stopping"))
        else if (status == "sending") PageNote(label("r.delivery.goingOut"))
    } else if (ended) {
        PageNote(label("r.delivery.ended.$status"))
    }
    if (!ended || total > 0) {
        for (state in listOf("sent", "replied", "failed", "unknown", "skipped")) {
            val count = counts.optInt(state)
            if (state == "sent" || count > 0) PageNote(outreachCount(session, "r.delivery.tally.$state", count))
        }
        if (counts.optInt("unknown") > 0) PageNote(label("r.delivery.unknownExplained"))
        OutreachBatchRecipients(session, path, counts, actions)
    }
}

@Composable
private fun OutreachBatchRecipients(session: PageSession, path: String, counts: JSONObject, actions: PageActions) {
    fun label(key: String) = outreachCopy(session, key)
    var filter by remember(path) { mutableStateOf("all") }
    var search by remember(path) { mutableStateOf("") }
    var query by remember(path) { mutableStateOf("") }
    // Pages are counted, not held, so a refresh while the batch sends keeps everything already shown.
    var pages by remember(path, filter, query) { mutableIntStateOf(1) }
    val read = readPage(listOf(path, filter, query, pages), actions.version) {
        outreachPages(session, clientMarketingQuery("$path/recipients",
            "state" to filter.takeUnless { it == "all" }.orEmpty(), "q" to query), "rows", pages)
    }
    ClientMarketingChoice(label("r.recipients.filterLabel"), filter,
        listOf("all", "sent", "pending", "failed", "unknown", "skipped").map {
            it to label("r.recipients.filters.$it") + " (${counts.optInt(if (it == "all") "recipients" else it)})"
        }) { filter = it }
    ClientMarketingField(label("r.recipients.search"), search, { search = it.take(200) })
    PageButton(label("r.recipients.search")) { query = search.trim() }
    if (read.failed) NessieErrorState(label("r.recipients.loadFailed"), onRetry = actions::refresh)
    val value = read.value
    if (value == null) return
    val rows = value.rows
    val total = value.total
    if (total != null && rows.size < total) {
        PageNote(outreachCopy(session, "r.recipients.showing", "shown" to rows.size, "total" to total))
    } else if (rows.isNotEmpty()) PageNote(outreachCount(session, "r.recipients.count", total ?: rows.size))
    if (rows.isEmpty()) NessieEmptyState(label("r.recipients.empty"))
    for (row in rows) key(row.id) { OutreachRecipient(session, row) }
    if (value.next.isNotEmpty()) PageButton(label("r.recipients.more"), !read.loading) { pages++ }
}

@Composable
private fun OutreachRecipient(session: PageSession, row: JSONObject) {
    fun label(key: String) = outreachCopy(session, key)
    val state = row.text("state")
    val detail = when {
        state == "skipped" && row.text("skipReason").isNotEmpty() -> label("r.skipReasons." + row.text("skipReason"))
        state == "failed" && row.text("failure").isNotEmpty() ->
            outreachCopy(session, "r.recipients.failedWith", "code" to row.text("failure"))
        state == "unknown" -> label("r.recipients.unknownDetail")
        state == "sent" -> session.copy.date(row.text("sentAt"))
        else -> ""
    }
    val target = when {
        row.text("conversationId").isNotEmpty() -> "/comms/conversations/${segment(row.text("conversationId"))}"
        row.text("contactId").isNotEmpty() -> "/comms/customers/${segment(row.text("contactId"))}"
        else -> ""
    }
    NessieListRow(
        row.clientMarketingLabel(),
        subtitle = listOf(row.text("address"), label("r.recipientStates.$state"), row.text("language"), detail)
            .filter(String::isNotEmpty).joinToString(" · "),
        accessory = if (target.isEmpty()) null else NessieRowAccessory.Chevron,
        onClick = if (target.isEmpty()) null else ({ session.open(target) }),
    )
}

internal data class OutreachPages(val rows: List<JSONObject>, val next: String, val total: Int?)

/** The first [pages] pages of a cursor list, read together. */
internal suspend fun outreachPages(session: PageSession, url: String, field: String, pages: Int): OutreachPages {
    var rows = emptyList<JSONObject>()
    var next = ""
    var total: Int? = null
    for (page in 0 until pages) {
        val data = session.get(clientMarketingQuery(url, "cursor" to next))
        rows = (rows + data.rows(field)).distinctBy { it.id }
        val meta = data.obj("meta")
        if (meta.has("total")) total = meta.optInt("total")
        next = meta.text("nextCursor")
        if (next.isEmpty()) break
    }
    return OutreachPages(rows, next, total)
}
