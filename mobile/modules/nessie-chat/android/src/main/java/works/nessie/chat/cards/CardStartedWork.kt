package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** The work a message started on a ticket, read as it stands now. */
@Composable
internal fun CardStartedWork(card: ConversationCard, pointer: JSONObject) {
    val id = pointer.text("taskId")
    val actions = rememberActions()
    val t = card.t
    val read = readPage(card.session.route.owner to id, actions.version) {
        val task = card.session.page(cardQuery("/api/v1/tasks", "ids" to id)).rows("data").firstOrNull { it.id == id }
        val work = card.session.get("/api/v1/tasks/${segment(id)}/work").rows("records")
            .firstOrNull { it.id == pointer.text("workId") }
        task to work
    }
    // Live work without an explicit goal is read every ten seconds, as on the web.
    val record = read.value?.second
    val polling = record != null && !record.optBoolean("goalEnabled") && TicketWorkWords.isLive(record.text("status"))
    val visible = pageCanAcknowledge()
    LaunchedEffect(polling, visible) {
        while (polling && visible && card.session.active()) {
            delay(10_000)
            actions.refresh()
        }
    }
    NessieCard {
        val result = read.value
        val work = result?.second
        val state = work?.text("status").orEmpty()
        val status = if (state.isEmpty()) null else card.session.ticket(
            "ticketWorkStarted.status", "status" to TicketWorkWords.status(card.session, state))
        NessieCardHeader(t("Started work"), status = status, tone = TicketWorkWords.tone(state))
        if (read.failed) {
            CardProse(card.session, card.twin)
            NessieErrorState(t("This card is unavailable."), onRetry = actions::refresh,
                layout = NessieStateLayout.Inline)
        }
        if (read.loading && result == null) NessieSpinner(label = t("Loading…"))
        if (result == null) return@NessieCard
        val task = result.first
        if (task == null) {
            CardText(t("This ticket isn’t available to you."))
        } else {
            val title = task.text("title").ifBlank { task.text("purpose") }.ifBlank { t("Untitled") }
            val project = segment(task.text("projectId"))
            if (project.isEmpty()) NessieText(title)
            else CardLink(card.session, title, cardQuery("/projects/$project/board", "task" to id))
        }
        val thread = work?.optJSONObject("thread") ?: return@NessieCard
        CardLink(card.session, t("Open the work thread"), cardChannelLink(
            cardJson("channelId" to thread.text("channelId"), "threadId" to thread.id)))
    }
}
