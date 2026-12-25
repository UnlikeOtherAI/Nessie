package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * An agent's offer to report a Nessie problem to Nessie Support. The person it was offered to sees the
 * question, then the agent's draft to edit and send, then where the answer will come; everyone else in the
 * conversation sees one quiet line and never the report.
 */
@Composable
internal fun CardSupportReport(
    card: ConversationCard, presenter: JSONObject, actions: PageActions,
) {
    val t = card.t
    val support = presenter.obj("supportReport")
    val id = presenter.text("cardId")
    val outcome = support.text("outcome")
    val agent = presenter.text("agentName").ifBlank { t("The agent") }
    val reporter = support.text("reporterName").ifBlank { t("Someone") }
    var writing by remember(id) { mutableStateOf(false) }
    var text by remember(id) { mutableStateOf<String?>(null) }
    val draft = text ?: support.text("draft")

    @Composable
    fun quiet(line: String) = CardText(line, NessieTextRole.Footnote, NessieColorRole.InkMuted)

    if (!support.optBoolean("reporter")) {
        if (outcome != "declined") {
            quiet(if (outcome == "open") {
                t("%1\$@ asked %2\$@ whether to report this to the Nessie team.", agent, reporter)
            } else {
                t("%@ reported this to Nessie Support.", reporter)
            })
        }
        return
    }
    if (outcome == "declined") {
        quiet(t("Not reported. Ask %@ if you change your mind.", agent))
        return
    }

    fun press(action: String) {
        val payload = cardJson("actionKey" to action)
        if (action == "send") payload.put("values", cardJson("report" to draft.trim()))
        actions.submit(action, t("Could not complete this action. Check the details and try again.")) {
            try {
                card.session.post("/api/v1/agents/agent-cards/${segment(id)}/respond", payload)
                card.refresh()
            } finally {
                actions.refresh()
            }
        }
    }

    val enabled = actions.busy == null
    NessieCard {
        if (presenter.text("status") == "open") {
            NessieCardHeader(if (writing) t("Report to Nessie Support")
                else t("Would you like me to report this to the Nessie team for fixing?"))
            if (writing) {
                quiet(t("Sent with it: your name, email, team and company, %@’s name, and your device and " +
                    "Nessie version. Nessie Support keeps these to reply to you. They cannot see this chat, " +
                    "and nobody else here sees this report.", agent))
                NessieFormField(t("%@ wrote this for you. Change anything you like.", agent)) {
                    NessieTextArea(draft, { text = it }, t("Report to Nessie Support"), enabled = enabled)
                }
                NessieButton(t("Send"), onClick = { press("send") }, enabled = enabled && draft.isNotBlank(),
                    isLoading = actions.busy == "send")
                NessieButton(t("Don’t send"), onClick = { press("decline") }, enabled = enabled,
                    variant = NessieButtonVariant.Secondary)
            } else {
                NessieButton(t("Yes, report it"), onClick = { writing = true }, enabled = enabled)
                NessieButton(t("Not now"), onClick = { press("decline") }, enabled = enabled,
                    variant = NessieButtonVariant.Secondary)
            }
        } else {
            val replied = outcome == "replied"
            NessieCardHeader(t("Reported to Nessie Support"), status = t(if (replied) "They replied" else "Sent"),
                tone = if (replied) NessieTone.Accent else NessieTone.Success)
            if (!replied) quiet(t("They will reply as soon as possible, in your direct messages."))
            support.text("sentText").lineSequence().map(String::trim).firstOrNull(String::isNotEmpty)
                ?.let { quiet(it) }
            val channel = segment(support.text("supportChannelId"))
            if (channel.isNotEmpty()) {
                CardLink(card.session, t(if (replied) "Read the reply" else "Open Nessie Support"),
                    "/channels/$channel")
            }
        }
    }
}
