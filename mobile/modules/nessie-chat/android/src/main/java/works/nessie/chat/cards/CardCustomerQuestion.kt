package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

/** The server's refusals of a customer question card, in the reader's language. */
internal fun customerQuestionRefusal(t: PageCopy, error: Exception): String? =
    when ((error as? PageFailure)?.detail?.text("code")) {
        "CLIENTS_QUESTION_UNAVAILABLE" ->
            t("This customer question is no longer available. Review the latest question before sharing an answer.")
        "AUTHORIZATION_UNAVAILABLE" ->
            t("Access is temporarily unavailable. Your answer has not been shared. Try again.")
        else -> null
    }

private fun customerQuestionSubtitle(t: PageCopy, status: String, delivery: String): String {
    if (status != "resolved") {
        return t("Sharing authorizes the agent to use your answer in its reply to this customer without another Send.")
    }
    return when (delivery) {
        "sent" -> t("Reply sent to this customer.")
        "access_required" -> t("Reply stopped because access could not be confirmed. Ask an account manager to " +
            "check access; your shared answer is saved.")
        "review_required" -> t("The reply needs review. Ask an account manager to review it in customer activity.")
        "stopped" -> t("The reply has not been sent. Ask an account manager to check customer activity; your " +
            "shared answer is saved.")
        else -> t("Answer shared; the customer’s agent is resuming.")
    }
}

/** The card as the person reads it: the server's structure with its labels in their language. */
internal fun customerQuestionCard(t: PageCopy, presenter: JSONObject): JSONObject {
    if (!presenter.optBoolean("clientsQuestion")) return presenter
    val card = JSONObject(presenter.toString())
    card.put("title", t("Answer for a customer"))
    card.put("subtitle", customerQuestionSubtitle(t, card.text("status"), card.text("clientsQuestionDelivery")))
    card.put("blocks", JSONArray(card.rows("blocks").map { block ->
        when (block.text("type")) {
            "input" -> if (block.text("key") == "answer") block.put("label", t("Answer to share with this customer"))
            "details" -> block.put("summary", t("Customer’s message"))
            "fields" -> {
                val labels = listOf(t("Customer"), t("Received by"), t("Subject"))
                block.put("items", JSONArray(block.rows("items").mapIndexed { index, item ->
                    labels.getOrNull(index)?.let { item.put("label", it) } ?: item
                }))
            }
        }
        block
    }))
    card.put("actions", JSONArray(card.rows("actions").map { action ->
        if (action.text("key") == "share_answer") action.put("label", t("Share answer")) else action
    }))
    card.optJSONObject("resolution")?.put("actionLabel", t("Answer shared"))
    return card
}
