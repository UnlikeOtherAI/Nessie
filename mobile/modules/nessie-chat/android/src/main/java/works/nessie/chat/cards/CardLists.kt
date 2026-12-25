package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** What says a listed ticket may read differently now. */
internal val TICKET_LIST_EVENTS = setOf("task.updated", "task.activity", "board.updated")
/** What the web rechecks a reference list on. It asks on no timer: only an open row's detail does. */
private val REFERENCE_LIST_EVENTS = setOf("directory.updated", "agent.updated", "comms.contacts.updated")

/** Lists an agent found: tickets ten to a page, records five, each opened in place. */
@Composable
internal fun CardLists(card: ConversationCard, part: String) {
    if (part != "Tickets") return CardListPage(card, part)
    CardTicketList(card, card.data(part).cardStrings("taskIds")) { CardListPage(card, part) }
}

@Composable
private fun CardListPage(card: ConversationCard, part: String) {
    val t = card.t
    val actions = rememberActions()
    var page by remember { mutableIntStateOf(0) }
    var selected by remember { mutableStateOf("") }
    val tickets = part == "Tickets"
    val pointer = card.data(part)
    val ids = pointer.cardStrings("taskIds").chunked(10)
    val base = if (tickets) "/api/v1/tasks" else "/api/v1/messaging/messages/${segment(card.message.id)}/reference-list"
    val path = if (tickets) cardQuery(base, "ids" to ids.getOrNull(page).orEmpty().joinToString(",")) else base
    InboxLive(
        card.session, "card-list:${card.message.id}:$base", null, actions.busy != null,
        events = if (tickets) TICKET_LIST_EVENTS else REFERENCE_LIST_EVENTS,
    ) { actions.refresh() }
    CardRead(card, path, actions, twin = true) { wire ->
        val rows = wire.rows("data")
        val pages = if (tickets) ids.size else ((rows.size + 4) / 5).coerceAtLeast(1)
        val current = page.coerceIn(0, (pages - 1).coerceAtLeast(0))
        val shown = if (tickets) {
            val byId = rows.associateBy { it.id }
            ids.getOrNull(current).orEmpty().mapNotNull(byId::get)
        } else rows.drop(current * 5).take(5)
        val title = if (tickets) "Tickets" else when (pointer.text("kind")) {
            "email" -> "Emails"
            "documents" -> "Documents"
            else -> "CRM records"
        }
        NessieCard {
            NessieCardHeader(t(title), status = rows.size.toString().takeIf { !tickets && rows.isNotEmpty() })
            if (shown.isEmpty()) {
                if (tickets) CardProse(card.session, card.twin) else CardText(t("No records to show."))
            }
            shown.forEach { row ->
                val label = row.text("title").ifBlank { row.text("purpose").ifBlank { t("Untitled") } }
                if (tickets) {
                    TicketLine(card, row)
                    if (ids.size == 1 && ids.first().size == 1) TicketTriageRow(card, row, actions::refresh)
                } else {
                    NessieButton(label, onClick = { selected = if (selected == row.id) "" else row.id })
                    if (selected == row.id && selected.isNotEmpty()) CardRecordDetail(card, base, selected)
                }
            }
            if (pages > 1) {
                NessieButtonRow {
                    NessieButton(t("Previous"), enabled = current > 0,
                        onClick = { page = current - 1; selected = "" })
                    NessieButton(t("Next"), enabled = current + 1 < pages,
                        onClick = { page = current + 1; selected = "" })
                }
                NessieText(t("Page %1\$lld of %2\$lld", current + 1, pages))
            }
        }
    }
}

@Composable
internal fun TicketLine(card: ConversationCard, task: JSONObject) {
    val label = task.text("title").ifBlank { task.text("purpose").ifBlank { card.t("Untitled") } }
    val project = segment(task.text("projectId"))
    // A ticket without a project opens with the team's follow-up tasks.
    val target = if (project.isNotBlank()) cardQuery("/projects/$project/board", "task" to task.id)
    else "/comms/tasks/${segment(task.id)}"
    CardLink(card.session, label, target)
    val state = listOf(ticketStatusLabel(card.t, task.text("status")),
        ticketPriorityLabel(card.t, task.text("priority")))
    CardText(state.filter(String::isNotEmpty).joinToString(" · "))
}

internal fun ticketStatusLabel(t: PageCopy, raw: String): String = when (raw) {
    "inbox" -> t("Inbox")
    "assigned" -> t("Assigned")
    "in_progress" -> t("In progress")
    "review" -> t("Review")
    "done" -> t("Done")
    "failed" -> t("Failed")
    "cancelled" -> t("Cancelled")
    "awaiting_approval" -> t("Awaiting approval")
    else -> raw
}

internal fun ticketPriorityLabel(t: PageCopy, raw: String): String = when (raw) {
    "low" -> t("Low")
    "medium" -> t("Medium")
    "high" -> t("High")
    "urgent" -> t("Urgent")
    else -> raw
}

@Composable
private fun CardRecordDetail(card: ConversationCard, base: String, item: String) {
    val actions = rememberActions()
    // Folder grants change on an ancestor and a CRM can revoke without an event, so an open detail also asks.
    InboxLive(card.session, "$base:$item", 30_000L, actions.busy != null, events = REFERENCE_LIST_EVENTS) {
        actions.refresh()
    }
    CardRead(card, cardQuery(base, "item" to item), actions) { wire ->
        val record = wire.obj("data")
        CardText(record.text("text"))
        record.rows("fields").forEach {
            NessieListRow(it.text("label"), subtitle = readableValue(card.t, it.opt("value")))
        }
        val target = when (record.text("kind")) {
            "crm" -> crmRecordPath(record.obj("scope"), record.id)
            "documents" -> cardQuery("/knowledge-base/spaces/${segment(record.text("spaceId"))}", "pageId" to record.id)
            "email" -> cardQuery("/admin/agents/${segment(record.text("agentId"))}/mailbox",
                "conversation" to record.text("conversationId"), "message" to record.id)
            else -> ""
        }
        CardLink(card.session, card.t("Open"), target)
    }
}

/** The record's own page, as the web names it: a mapped object keeps its object, people and companies theirs. */
private fun crmRecordPath(scope: JSONObject, id: String): String {
    val kind = scope.text("kind")
    val provider = scope.text("provider")
    val team = scope.text("teamId")
    if (provider.isEmpty() || team.isEmpty() || id.isEmpty()) return ""
    val source = segment(provider) + "/" + segment(team)
    val objectId = scope.text("objectId")
    if (kind == "objects" && objectId.isNotEmpty()) {
        return "/comms/records/$source/${segment(objectId)}/${segment(id)}"
    }
    return "/comms/${if (kind == "businesses") "businesses" else "customers"}/$source/${segment(id)}"
}

/** A record value of any shape, in words and never as raw JSON. */
private fun readableValue(t: PageCopy, value: Any?): String = when (value) {
    null, JSONObject.NULL -> t("Empty")
    is Boolean -> t(if (value) "Yes" else "No")
    is String, is Number -> value.toString()
    is JSONArray -> (0 until value.length()).joinToString("\n") { readableValue(t, value.opt(it)) }
    is JSONObject -> value.keys().asSequence()
        .joinToString("\n") { it + ": " + readableValue(t, value.opt(it)) }
    else -> t("Empty")
}
