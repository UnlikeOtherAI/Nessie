package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

internal fun outboxStageName(store: OutboxQueueState, stage: String): String =
    store.summary?.rows("lifecycle").orEmpty().firstOrNull { it.text("key") == stage }?.text("label")
        ?.ifEmpty { null } ?: stage

/** What narrows the list from outside the filter sheet, each with its own way out. */
@Composable
internal fun OutboxScopeChips(
    session: PageSession, unsent: Boolean, stage: String, request: String,
    clearUnsent: () -> Unit, clearStage: () -> Unit, clearRequest: () -> Unit,
) {
    if (!unsent && stage.isEmpty() && request.isEmpty()) return
    NessieChipStrip {
        if (unsent) NessieChip(outreachCopy(session, "b.sales.unsent"), onRemove = clearUnsent)
        if (stage.isNotEmpty()) NessieChip(stage, onRemove = clearStage)
        if (request.isNotEmpty()) NessieChip(outreachCopy(session, "b.queue.requestChip", "request" to request),
            onRemove = clearRequest)
    }
}

@Composable
internal fun OutboxEmpty(
    session: PageSession, view: String, delivery: String, mine: Boolean, criteria: List<Pair<String, String>>,
    request: String, counts: JSONObject?, openStage: (String) -> Unit, openQueue: () -> Unit,
) {
    fun label(key: String) = outreachCopy(session, key)
    // No agent has prepared anything for this reader yet.
    val firstTime = view == "to_review" && criteria.isEmpty() && request.isEmpty() && counts != null &&
        counts.keys().asSequence().all { counts.optInt(it) == 0 }
    val stage = criteria.firstOrNull { it.first == "lifecycle" }?.second.orEmpty()
    when {
        view == "sent" && delivery.isNotEmpty() -> NessieEmptyState(label("b.tracking.noMatches"))
        mine -> NessieEmptyState(label("b.empty.mine"))
        firstTime -> NessieEmptyState(label("b.empty.firstTitle"), message = label("b.empty.firstBody"))
        stage.isNotEmpty() -> NessieEmptyState(label("b.empty.lifecycle")) {
            InboxReplacementStage(session, stage, openStage)
            NessieButton(label("b.empty.openQueue"), openQueue, variant = NessieButtonVariant.Secondary)
        }
        else -> NessieEmptyState(label(
            if (criteria.contains("unsent" to "true") && view.isEmpty()) "b.empty.unsent" else "b.empty.$view"))
    }
}
