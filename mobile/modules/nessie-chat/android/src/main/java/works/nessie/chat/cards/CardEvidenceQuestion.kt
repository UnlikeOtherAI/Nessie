package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** The evidence behind a question about a paged result: what was picked and what that page says now. */
internal class PagedEvidence(
    val selected: JSONObject,
    val current: JSONObject?,
    val refreshing: Boolean,
    val refreshError: String?,
    val refresh: () -> Unit,
)

/** A question about one selected result or chart period. Picking never sends; only Ask does, into the thread. */
@Composable
internal fun CardEvidenceQuestion(
    card: ConversationCard,
    selection: JSONObject,
    question: String,
    onQuestion: (String) -> Unit,
    paged: PagedEvidence? = null,
) {
    val t = card.t
    val actions = rememberActions()
    var sent by remember { mutableStateOf(false) }
    // The receipt the server called expired: a refreshed one is not.
    var expiredReceipt by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableStateOf("" to "") }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000)
            now = System.currentTimeMillis()
        }
    }
    if (sent) {
        CardText(t("Question sent to the thread."), color = NessieColorRole.InkMuted)
        return
    }
    val receipt = paged?.current?.text("receipt").orEmpty()
    // A receipt starts with the millisecond it runs out; the server still verifies it.
    val deadline = receipt.substringBefore('.').toLongOrNull()
    val stale = expiredReceipt == receipt || (deadline != null && deadline <= now)

    fun ask() {
        if (deadline != null && deadline <= System.currentTimeMillis()) {
            expiredReceipt = receipt
            return
        }
        actions.submit("ask", t("Couldn’t send your question. Reopen the source and try again.")) {
            val content = question.trim().ifEmpty { t("Why this one?") }
            if (attempt.second != content) attempt = UUID.randomUUID().toString() to content
            val root = card.message.text("rootMessageId").ifEmpty { card.message.id }
            val body = cardJson("content" to content, "investigation" to selection,
                "rootMessageId" to root, "clientMessageId" to attempt.first)
            paged?.current?.let { body.put("pagedEvidence", it) }
            val agent = card.message.text("agentId")
            if (agent.isNotEmpty()) {
                val mention = cardJson("type" to "agent", "agentId" to agent)
                val principal = card.message.text("onBehalfOfUserId")
                if (principal.isNotEmpty()) mention.put("principalUserId", principal)
                body.put("agentMentions", org.json.JSONArray().put(mention))
            }
            try {
                card.session.post("/api/v1/messaging/threads/${segment(card.threadId)}/messages", body)
            } catch (error: PageFailure) {
                if (error.detail?.text("code") != "SEARCH_EVIDENCE_EXPIRED") throw error
                expiredReceipt = receipt
                return@submit
            }
            sent = true
            onQuestion("")
            card.session.open("${card.threadPath}/replies/${segment(root)}")
        }
    }

    NessieFormField(t("Your question")) {
        NessieTextArea(question, { onQuestion(it.take(1000)) }, t("Why this one?"), minLines = 1,
            enabled = actions.busy == null)
    }
    val current = paged?.current
    if (paged != null && current == null) {
        CardText(t("“%@” is no longer on this page. Choose another result to use your question.",
            paged.selected.obj("result").text("title")), color = NessieColorRole.InkMuted)
    } else if (paged != null && stale) {
        CardText(t("These results have expired. Refreshing runs another paid web search."),
            color = NessieColorRole.InkMuted)
        NessieButton(t("Refresh search"), onClick = paged.refresh, isLoading = paged.refreshing,
            enabled = actions.busy == null)
        paged.refreshError?.let { CardText(it, color = NessieColorRole.InkMuted) }
    } else {
        val refreshed = paged != null && current != null && current.text("receipt") != paged.selected.text("receipt")
        if (refreshed && paged != null && current != null) {
            val same = sameResult(current.obj("result"), paged.selected.obj("result"))
            CardText(t(if (same) "This result is still on the page."
                else "This result has changed. Review it before sending your question."),
                color = NessieColorRole.InkMuted)
        }
        NessieButton(t(if (refreshed) "Confirm and ask" else "Ask"), onClick = ::ask,
            isLoading = actions.busy != null, enabled = paged?.refreshing != true)
    }
    if (!stale) actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
}

private fun sameResult(first: JSONObject, second: JSONObject) =
    listOf("url", "title", "snippet", "source", "date").all { first.cardScalar(it) == second.cardScalar(it) }

private class ChartPeriod(val index: Int, val value: Any, val label: String)

/** Distinct periods that have something plotted; a period drawn twice cannot name one point. */
private fun chartPeriods(projection: JSONObject): List<ChartPeriod> {
    val binding = projection.obj("definition").obj("binding")
    val series = binding.rows("series").map { it.text("key") }
    val rows = projection.obj("dataset").rows("rows")
    val counts = rows.groupingBy { it.cardScalar(binding.text("x")) }.eachCount()
    return rows.mapIndexedNotNull { index, row ->
        val label = row.cardScalar(binding.text("x"))
        val value = row.opt(binding.text("x"))
        if (value == null || label.isEmpty() || label.length > 128 || counts[label] != 1) null
        else if (series.none { row.opt(it) is Number }) null
        else ChartPeriod(index, value, label)
    }
}

/** Picks up to seven consecutive plotted periods of a chart to ask about. */
@Composable
internal fun CardChartPeriodQuestion(card: ConversationCard, embedId: String, projection: JSONObject) {
    val t = card.t
    val fetchedAt = projection.obj("dataset").text("fetchedAt")
    if (projection.obj("definition").text("kind") != "timeseries" || fetchedAt.isEmpty()) return
    val periods = chartPeriods(projection)
    if (periods.isEmpty()) return
    var startLabel by remember(embedId) { mutableStateOf<String?>(null) }
    var endLabel by remember(embedId) { mutableStateOf<String?>(null) }
    var question by remember(embedId) { mutableStateOf("") }
    val label = t("Ask about a chart period")
    NessieSelect(label, startLabel, {
        startLabel = it
        endLabel = null
    }, periods.map { NessieOption(it.label, it.label) })
    val first = periods.indexOfFirst { it.label == startLabel }
    if (first < 0) return
    val start = periods[first]
    val interval = periods.drop(first).take(7).withIndex()
        .takeWhile { (offset, period) -> period.index == start.index + offset }.map { it.value }
    val end = interval.firstOrNull { it.label == endLabel } ?: start
    if (interval.size > 1) {
        NessieFormField(t("Through")) {
            NessieSelect(t("Through"), end.label, { endLabel = it },
                interval.map { NessieOption(it.label, it.label) })
        }
    }
    val selection = cardJson("kind" to "chart", "messageId" to card.message.id, "embedId" to embedId,
        "fetchedAt" to fetchedAt, "period" to start.value)
    if (end.label != start.label) selection.put("endPeriod", end.value)
    key(start.label, end.label) {
        CardEvidenceQuestion(card, selection, question, { question = it })
    }
}
