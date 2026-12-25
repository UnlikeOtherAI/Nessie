package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.NessieStageTag

private val SHIPPED_STAGES = mapOf("uncontacted" to "Uncontacted", "cold" to "Contacted · Cold",
    "prospect" to "Prospect", "client" to "Client", "rejected" to "Rejected", "cancelled" to "Cancelled",
    "other" to "Other")

/** A shipped stage name is translated; a team's own name travels as written. */
internal fun PageSession.inboxStageLabel(stage: JSONObject): String {
    val key = stage.text("key")
    val label = stage.text("label")
    return if (SHIPPED_STAGES[key] == label) inbox("outbox.sales.marks.$key") else label
}

/** The stage a conversation's customer is at, as the web's `LifecycleStagePill` names it. */
internal fun PageSession.inboxStageTag(row: JSONObject): NessieStageTag? {
    val stage = row.obj("lifecycle")
    return if (stage.length() == 0) null else NessieStageTag(inboxStageLabel(stage), clientsStage(stage))
}

/** A saved queue link can outlive a stage its administrator retired: offer the one that replaced it. */
@Composable
internal fun InboxReplacementStage(session: PageSession, stage: String, open: (String) -> Unit) {
    val path = "$CLIENTS_API/outbox/lifecycle"
    val rules = readPage(path, 0) { session.get(path) }.value ?: return
    val next = rules.obj("retired").text(stage)
    val replacement = rules.rows("stages").firstOrNull { next.isNotEmpty() && it.text("key") == next } ?: return
    PageButton(session.inboxStageLabel(replacement)) { open(next) }
}
