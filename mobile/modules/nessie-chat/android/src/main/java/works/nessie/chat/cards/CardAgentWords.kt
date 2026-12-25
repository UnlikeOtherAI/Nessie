package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Where a card stands, in one word; a sign-in card follows the hand-off instead. */
internal fun agentBadge(t: PageCopy, card: JSONObject): Pair<String, NessieTone> {
    val status = card.text("status")
    val login = card.obj("browserLogin")
    val answeredInChat = card.obj("chatAnswer").length() > 0
    if (login.length() > 0) {
        if (status == "resolved") return t("Handed back") to NessieTone.Success
        if (status == "open") return when (login.text("state")) {
            "open" -> t("Computer open") to NessieTone.Warning
            "signed_in" -> t("Ready to hand back") to NessieTone.Success
            else -> t("Waiting for you") to NessieTone.Accent
        }
    }
    return when (status) {
        "resolved" -> t(if (answeredInChat) "Answered in chat" else "Answered") to NessieTone.Success
        "cancelled" -> t(if (answeredInChat) "Closed in chat" else "Cancelled") to NessieTone.Neutral
        "expired" -> t("Expired") to NessieTone.Warning
        else -> t("Waiting for an answer") to NessieTone.Accent
    }
}

internal fun agentTitle(t: PageCopy, card: JSONObject): String {
    val portrait = card.optJSONObject("portrait")
        ?: return card.text("title").ifBlank { card.text("agentName") }
    return if (portrait.optBoolean("self")) t("What would you like me to look like?")
    else t("What should %@ look like?", portrait.text("targetName"))
}

/** Done on a sign-in card waits for the sign-in and for the computer to be handed back. */
internal fun agentRefusal(t: PageCopy, error: Exception): String? =
    when ((error as? PageFailure)?.detail?.text("code")) {
        "BROWSER_SIGN_IN_STILL_OPEN" ->
            t("The computer is still open. Press Hand back there, which closes it and finishes this.")
        "BROWSER_SIGN_IN_MISSING" -> t("Take the controls and sign in first, then hand the computer back.")
        else -> null
    }

/** Who still has to answer, what became of a portrait, or who answered and when. */
@Composable
internal fun CardReceipt(card: ConversationCard, presenter: JSONObject) {
    val t = card.t
    val waiting = presenter.cardStrings("waitingFor").filter(String::isNotBlank).joinToString(", ")
    val receipt = presenter.obj("chatAnswer").takeIf { it.length() > 0 } ?: presenter.obj("resolution")
    val portrait = when (presenter.obj("portrait").text("outcome")) {
        "pending" -> t("Generating your avatar…")
        "saved" -> t("Avatar saved.")
        "default" -> t("The default icon is in use.")
        "failed" -> t("Couldn’t generate the avatar. Ask the agent to try again.")
        "superseded" -> t("A newer avatar choice replaced this one.")
        else -> ""
    }
    CardText(portrait, NessieTextRole.Footnote, NessieColorRole.InkMuted)
    val at = receipt.text("at").takeIf(String::isNotBlank)?.let(t::date).orEmpty()
    val words = if (presenter.text("status") == "open") {
        if (presenter.text("action") == "none" && waiting.isNotEmpty()) t("Waiting for %@", waiting) else ""
    } else if (portrait.isNotEmpty()) ""
    else listOf(receipt.text("actionLabel"), receipt.text("byName"), at)
        .filter(String::isNotBlank).joinToString(" · ")
    CardText(words, NessieTextRole.Footnote, NessieColorRole.InkMuted)
}
