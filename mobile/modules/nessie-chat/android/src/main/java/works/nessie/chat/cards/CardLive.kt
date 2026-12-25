package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** Reads a card again after the web's own interval, for as long as the card is drawn. */
@Composable
private fun CardPoll(actions: PageActions, seconds: Int?) {
    LaunchedEffect(actions.version, seconds) {
        if (seconds != null) {
            delay(seconds * 1_000L)
            actions.refresh()
        }
    }
}

/** A live doorway into another conversation. It holds no state of its own. */
@Composable
internal fun CardConversation(card: ConversationCard, record: JSONObject, actions: PageActions) {
    val t = card.t
    val channel = record.obj("channel")
    val run = record.optJSONObject("activeRun")
    CardPoll(actions, if (run != null) 15 else 60)
    val (status, tone) = when (run?.text("status")) {
        "running" -> "Running" to NessieTone.Success
        "pending" -> "Queued" to NessieTone.Neutral
        "waiting_approval" -> "Waiting for approval" to NessieTone.Warning
        "waiting_input" -> "Needs a reply" to NessieTone.Warning
        else -> when (record.text("lastRunOutcome")) {
            "completed" -> "Done" to NessieTone.Neutral
            "failed" -> "Failed" to NessieTone.Danger
            "cancelled" -> "Cancelled" to NessieTone.Neutral
            else -> "Not started" to NessieTone.Neutral
        }
    }
    val label = channel.text("label")
    val room = when {
        channel.text("systemChannelType") == "personal_assistant" -> t("Personal Assistant")
        channel.text("type") == "dm" -> label.ifEmpty { t("Direct message") }
        channel.text("projectName").isEmpty() -> "#$label"
        else -> "#$label · " + channel.text("projectName")
    }
    NessieCardHeader(conversationTitle(t, record), eyebrow = room, status = t(status), tone = tone)
    CardText(run?.text("progressLine").orEmpty().ifBlank { t.lastMessageLine(record) }
        .ifBlank { t("Nothing said yet") })
    CardText(t.date(record.text("lastActivityAt")))
    val unread = record.optInt("unreadCount")
    if (unread > 0) NessiePill(t("%lld unread", unread), tone = NessieTone.Accent)
    CardLink(card.session, t("Open conversation"),
        cardChannelLink(cardJson("channelId" to channel.id, "threadId" to record.id)))
}

/** The agent's checklist for this message: started steps stay visible, an untouched tail folds. */
@Composable
internal fun CardTodo(card: ConversationCard, todo: JSONObject, actions: PageActions) {
    val t = card.t
    val status = todo.text("status")
    CardPoll(actions, if (status == "open" || status == "running") 15 else null)
    val steps = todo.rows("steps")
    val done = steps.count { it.text("status") == "completed" }
    val rest = steps.filter { it.text("status") == "pending" && it.text("note").isBlank() }.drop(2)
    val folded = rest.map { it.id }.toSet()
    var expanded by remember { mutableStateOf(false) }
    val label = when (status) {
        "open" -> t("Open")
        "running" -> t("Running")
        "completed" -> t("Completed")
        "cancelled" -> t("Cancelled")
        else -> null
    }
    NessieCardHeader(todo.text("title"), status = label,
        tone = if (status == "completed") NessieTone.Success else NessieTone.Accent)
    CardText(t("%1\$lld of %2\$lld steps completed", done, steps.size))
    steps.filter { it.id !in folded }.forEach { TodoStep(t, it) }
    if (rest.isNotEmpty()) {
        NessieDisclosure(t("More steps: %lld", rest.size), expanded, { expanded = it }) {
            rest.forEach { TodoStep(t, it) }
        }
    }
}

@Composable
private fun TodoStep(t: PageCopy, step: JSONObject) {
    val status = step.text("status")
    val label = when (status) {
        "pending" -> t("Not started")
        "running" -> t("Running")
        "completed" -> t("Done")
        "failed" -> t("Failed")
        "skipped" -> t("Skipped")
        else -> null
    }
    val counted = step.optJSONObject("progress")?.let { progress ->
        val done = progress.optInt("done")
        val unit = progress.text("unit")
        val amount = if (progress.isNull("total")) listOf(done.toString(), unit).filter(String::isNotEmpty)
            .joinToString(" ") else t("%1\$lld of %2\$lld", done, progress.optInt("total"))
        val failed = progress.optInt("failed")
        if (failed > 0) amount + " · " + t("%lld failed", failed) else amount
    }
    val note = step.text("note").takeIf { status in setOf("pending", "running", "failed") }
    val detail = listOfNotNull(counted, note?.takeIf(String::isNotEmpty)).joinToString("\n")
    NessieListRow(step.text("title"), subtitle = detail.ifEmpty { null }, meta = label)
}
