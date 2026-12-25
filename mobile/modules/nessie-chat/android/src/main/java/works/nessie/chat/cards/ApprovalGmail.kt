package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/**
 * Stopping the asking belongs beside the question: approve this send and add the rule that lets the agent
 * send from this Gmail account without confirming. It never applies to a schedule or an automation.
 */
@Composable
internal fun ApprovalGmailRule(
    card: ConversationCard, id: String, enabled: Boolean, decide: (Boolean, Int?, String) -> Unit,
) {
    val t = card.t
    val actions = rememberActions()
    var duration by remember(id) { mutableStateOf("30d") }
    val ready = enabled && actions.busy == null
    NessieSelect(t("How long to stop asking"), duration, { duration = it }, listOf(
        NessieOption("today", t("for today")), NessieOption("30d", t("for 30 days")),
        NessieOption("forever", t("until I turn it off")),
    ), enabled = ready)
    NessieButton(t("Approve, and don’t ask again"), enabled = ready, isLoading = actions.busy != null,
        variant = NessieButtonVariant.Secondary, onClick = {
            actions.submit("grant", t("Could not save that rule")) {
                card.session.post("/api/v1/comms/gmail/send-grants/from-approval",
                    cardJson("approvalId" to id, "duration" to duration, "mode" to "always"))
                decide(true, null, "")
            }
        })
    CardText(t("Adds a rule to Connected accounts: this agent may send from this Gmail account without " +
        "confirming. It never applies to a schedule or an automation."),
        NessieTextRole.Footnote, NessieColorRole.InkMuted)
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
}
