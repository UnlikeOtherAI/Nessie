package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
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
        val workId = pointer.text("workId")
        val work = if (workId.isEmpty()) null else card.session.get("/api/v1/tasks/${segment(id)}/work")
            .rows("records").firstOrNull { it.id == workId }
        task to work
    }
    // Refresh visible progress while work is live or the card tracks the ticket alone.
    val record = read.value?.second
    val polling = if (record == null) pointer.text("workId").isEmpty() && read.value?.first != null
        else TicketWorkWords.isLive(record.text("status"))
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
        NessieCardHeader(t("Ticket"), status = status, tone = TicketWorkWords.tone(state))
        if (read.failed) {
            NessieErrorState(t("This card is unavailable."), onRetry = actions::refresh,
                layout = NessieStateLayout.Inline)
        }
        if (read.loading && result == null) NessieSpinner(label = t("Loading…"))
        if (result == null) return@NessieCard
        val task = result.first
        if (task == null) {
            CardText(t("This ticket isn’t available to you."))
        } else {
            val name = task.text("title").ifBlank { task.text("purpose") }.ifBlank { t("Untitled") }
            val title = listOf(task.text("key"), name).filter { it.isNotBlank() }.joinToString(" · ")
            NessieText(card.session.projStatusLabel(task.text("status")), role = NessieTextRole.Footnote)
            val project = segment(task.text("projectId"))
            if (project.isEmpty()) NessieText(title)
            else CardLink(card.session, title, cardQuery("/projects/$project/board", "task" to id))
        }
        if (task == null) return@NessieCard
        work?.optJSONObject("thread")?.let { thread ->
            CardLink(card.session, t("Open the work thread"), cardChannelLink(
                cardJson("channelId" to thread.text("channelId"), "threadId" to thread.id)))
        }
        var expanded by remember(card.session.route.owner, id) { mutableStateOf(false) }
        val strings = LocalNessieStrings.current
        NessieLink(
            card.session.ticket("common.activity.title"),
            onClick = { expanded = !expanded },
            modifier = Modifier.semantics { stateDescription = if (expanded) strings.hide else strings.show },
            icon = if (expanded) NessieIconName.ChevronDown else NessieIconName.ChevronRight,
        )
        if (expanded) {
            val store = remember(card.session.route.owner, id) {
                TicketStore(card.session, actions, task.text("projectId"), null, id, false, chatTimeline = true)
            }
            LaunchedEffect(store) { store.readActivityNames() }
            LaunchedEffect(store, visible) {
                if (!visible) return@LaunchedEffect
                store.readHistory()
                while (card.session.active()) {
                    delay(10_000)
                    // Leave older pages in place while someone is reading them.
                    if (store.activity.size <= 20) store.readHistory()
                }
            }
            TicketActivitySection(store)
        }
    }
}
