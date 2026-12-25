package works.nessie.chat

import android.util.Log
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import works.nessie.ui.*

private val PRIORITY_CHOICES = listOf("low", "medium", "high", "urgent")

/** What can be decided about a listed ticket without leaving the chat: its priority, and asking why. */
@Composable
internal fun TicketTriageRow(card: ConversationCard, task: JSONObject, refresh: () -> Unit) {
    if (task.optBoolean("viewerCanSetPriority")) TicketPriorityControl(card, task, refresh)
    TicketReferenceButton(card, "explain", listOf(task), refresh)
}

private data class PriorityDraft(val priority: String, val revision: String, val previous: String)

/** A new priority is saved against the ticket as it was read; a ticket changed since is shown first. */
@Composable
private fun TicketPriorityControl(card: ConversationCard, task: JSONObject, refresh: () -> Unit) {
    val session = card.session
    val actions = rememberActions()
    var draft by remember(task.id) { mutableStateOf<PriorityDraft?>(null) }
    val current = task.text("priority")
    val chosen = draft
    val changed = chosen != null && (task.text("updatedAt") != chosen.revision || current != chosen.previous)
    fun name(priority: String) = session.proj("taskDialog.priority.$priority")
    val title = task.text("title").ifBlank { task.text("purpose") }
    NessieSelect(
        session.ticket("ticketTriage.priorityFor", "title" to title), value = chosen?.priority ?: current,
        onChange = { priority ->
            actions.clearError()
            draft = if (priority == current) null else PriorityDraft(priority, task.text("updatedAt"), current)
        },
        options = PRIORITY_CHOICES.map { NessieOption(it, name(it)) }, enabled = actions.busy == null,
    )
    if (chosen == null) return
    if (changed) {
        CardText(
            session.ticket("ticketTriage.changed", "current" to name(current), "intended" to name(chosen.priority)),
        )
    }
    actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
    NessieButtonRow {
        NessieButton(
            if (changed) session.ticket("ticketTriage.applyLatest") else session.proj("common.save"),
            onClick = {
                actions.submit("priority", session.ticket("ticketTriage.saveFailed")) {
                    val body = JSONObject().put("priority", chosen.priority)
                        .put("expectedRevision", task.text("updatedAt")).put("expectedPriority", current)
                    try {
                        session.exchange("/api/v1/tasks/${segment(task.id)}/priority", "POST", body)
                        draft = null
                    } catch (error: PageFailure) {
                        // A ticket changed since is read again, and the choice offered against what it says.
                        if (error.code != "TASK_REVISION_CHANGED") throw error
                        Log.i("NessieCards", "The ticket changed before its priority was saved", error)
                    }
                    refresh()
                }
            },
            variant = NessieButtonVariant.Primary, size = NessieButtonSize.Compact,
            isLoading = actions.busy != null,
        )
        NessieButton(
            session.proj("common.cancel"), onClick = { draft = null }, size = NessieButtonSize.Compact,
            enabled = actions.busy == null,
        )
    }
}

/** Posts a question or a shortlist about listed tickets under the card's message. Only the press writes. */
@Composable
internal fun TicketReferenceButton(
    card: ConversationCard, action: String, tasks: List<JSONObject>, refresh: () -> Unit,
) {
    if (card.threadId.isEmpty() || tasks.isEmpty()) return
    val session = card.session
    val actions = rememberActions()
    var sent by remember { mutableStateOf("") }
    val ids = tasks.map { it.id }.sorted()
    // A changed ticket may be asked about again; the same shortlist is the same decision.
    val parts = if (action == "send") ids else tasks.map { it.id + "@" + it.text("updatedAt") }.sorted()
    val selection = action + ":" + parts.joinToString(",")
    NessieButton(
        session.ticket(if (sent == selection) "ticketTriage.sent" else "ticketTriage.action.$action"),
        onClick = {
            actions.submitRecovering("reference", { error ->
                Log.i("NessieCards", "Tickets were not sent", error)
                val code = (error as? PageFailure)?.code
                if (code == "TICKET_REFERENCE_UNAVAILABLE" || code == "TICKET_WORK_THREAD_READ_ONLY") refresh()
                session.ticket("ticketTriage.sendFailed")
            }) {
                val message = card.message.id
                val seed = listOf(session.route.owner, card.threadId, message, selection).joinToString("\n")
                val key = MessageDigest.getInstance("SHA-256").digest(seed.toByteArray())
                    .joinToString("") { "%02x".format(it) }
                var content = session.ticket("ticketTriage.message.$action", "ids" to ids.joinToString(", "))
                // A long list is summarised; the tickets themselves travel in the reference.
                if (content.length > 4000) {
                    content = session.ticket("ticketTriage.action.$action") + " · " +
                        session.ticket("ticketTriage.selected", "count" to ids.size)
                }
                val reference = JSONObject().put("action", action).put("messageId", message)
                    .put("taskIds", JSONArray(ids))
                session.post(
                    "/api/v1/messaging/threads/${segment(card.threadId)}/messages",
                    JSONObject().put("clientMessageId", "ticket:$key")
                        .put("rootMessageId", card.message.text("rootMessageId").ifEmpty { message })
                        .put("content", content).put("ticketReference", reference),
                )
                sent = selection
            }
        },
        size = NessieButtonSize.Compact, isLoading = actions.busy != null, enabled = sent != selection,
    )
    actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
}
