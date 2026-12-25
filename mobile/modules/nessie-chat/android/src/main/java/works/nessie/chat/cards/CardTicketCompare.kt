package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import java.text.Collator
import works.nessie.ui.*

private const val COMPARE_PAGE = 10
private val priorityRanks = mapOf("urgent" to 0, "high" to 1, "medium" to 2, "low" to 3)

private fun JSONObject.ticketTitle() = text("title").ifBlank { text("purpose") }

/**
 * A ticket list with its comparison: every listed ticket filtered by title, sorted, and narrowed to the
 * ones this person shortlisted. The shortlist stays on this device.
 */
@Composable
internal fun CardTicketList(card: ConversationCard, ids: List<String>, paged: @Composable () -> Unit) {
    val store = PersonStore.preferences(LocalContext.current, PersonPreferences.TicketShortlists)
    val key = PersonStore.key(card.session.route, card.message.id)
    var shortlist by remember(key) {
        mutableStateOf(store.getStringSet(key, emptySet()).orEmpty().filter { it in ids }.toSet())
    }
    var comparing by remember(key) { mutableStateOf(shortlist.isNotEmpty()) }
    if (comparing) {
        TicketComparison(card, ids, shortlist) { id ->
            shortlist = if (id in shortlist) shortlist - id else shortlist + id
            store.edit().putStringSet(key, shortlist).apply()
        }
    } else {
        paged()
    }
    if (ids.size > 1) NessieLink(card.t("Compare tickets"), onClick = { comparing = !comparing })
}

@Composable
private fun TicketComparison(
    card: ConversationCard, ids: List<String>, shortlist: Set<String>, toggle: (String) -> Unit,
) {
    val t = card.t
    val actions = rememberActions()
    var filter by remember { mutableStateOf("") }
    var order by remember { mutableStateOf("original") }
    var only by remember { mutableStateOf(false) }
    var page by remember { mutableIntStateOf(0) }
    // The server reads fifty tickets at a time.
    val read = readPage(ids, actions.version) {
        val rows = ids.chunked(50).flatMap { batch ->
            card.session.page(cardQuery("/api/v1/tasks", "ids" to batch.joinToString(","))).rows("data")
        }.associateBy { it.id }
        ids.mapNotNull(rows::get)
    }
    InboxLive(
        card.session, "card-compare:${card.message.id}", null, read.loading || actions.busy != null,
        events = TICKET_LIST_EVENTS,
    ) { actions.refresh() }
    NessieCard {
        NessieCardHeader(t("Tickets"), status = ids.size.toString())
        NessieTextField(filter, { filter = it; page = 0 }, t("Filter by title"))
        NessieSelect(t("Sort tickets"), order, { order = it; page = 0 }, listOf(
            NessieOption("original", t("Original order")), NessieOption("priority", t("Priority")),
            NessieOption("title", t("Title")),
        ))
        NessieSwitchRow(t("Shortlist only"), only, { only = it; page = 0 })
        val all = read.value
        if (all == null) {
            if (read.failed) NessieErrorState(t("This card is unavailable."), onRetry = actions::refresh,
                layout = NessieStateLayout.Inline)
            else NessieSpinner(label = t("Loading…"))
            return@NessieCard
        }
        val needle = filter.trim()
        var rows = all.filter { task ->
            (!only || task.id in shortlist) && (needle.isEmpty() || task.ticketTitle().contains(needle, true))
        }
        if (order == "priority") rows = rows.sortedBy { priorityRanks[it.text("priority")] ?: 4 }
        if (order == "title") {
            val collator = Collator.getInstance(t.locale)
            rows = rows.sortedWith { left, right -> collator.compare(left.ticketTitle(), right.ticketTitle()) }
        }
        val pages = ((rows.size + COMPARE_PAGE - 1) / COMPARE_PAGE).coerceAtLeast(1)
        val current = page.coerceIn(0, pages - 1)
        if (rows.isEmpty()) CardText(t("No tickets match."))
        rows.drop(current * COMPARE_PAGE).take(COMPARE_PAGE).forEach { task ->
            val title = task.ticketTitle().ifBlank { t("Untitled") }
            NessieChoiceRow(title = t("Shortlist %@", title), isSelected = task.id in shortlist,
                kind = NessieChoiceKind.Multiple, onClick = { toggle(task.id) })
            TicketLine(card, task)
            TicketTriageRow(card, task, actions::refresh)
        }
        if (shortlist.isNotEmpty()) {
            CardText(t("Selected: %lld", shortlist.size))
            val chosen = all.filter { it.id in shortlist }
            TicketReferenceButton(card, "send", chosen, actions::refresh)
            if (chosen.size > 1) TicketReferenceButton(card, "compare", chosen, actions::refresh)
        }
        if (all.size < ids.size) {
            CardText(t("Some tickets here are not shown because you do not have access to them."))
        }
        if (pages > 1) {
            NessieButtonRow {
                NessieButton(t("Previous"), enabled = current > 0, onClick = { page = current - 1 })
                NessieButton(t("Next"), enabled = current + 1 < pages, onClick = { page = current + 1 })
            }
            NessieText(t("Page %1\$lld of %2\$lld", current + 1, pages))
        }
    }
}
