package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import org.json.JSONObject
import works.nessie.ui.*

internal fun JSONObject.mailInvitation(): JSONObject? =
    optJSONObject("calendarInvite")?.takeIf {
        it.text("uid").isNotBlank() && it.text("startsAt").isNotBlank()
    }

internal fun JSONObject.mailDeliveryReport(): JSONObject? =
    optJSONObject("deliveryReport")?.takeIf { report ->
        listOf("action", "status", "finalRecipient", "diagnostic").any { report.text(it).isNotBlank() }
    }

private val mailRsvpAnswers = listOf("accept" to "accepted", "tentative" to "tentative", "decline" to "declined")

/** The answer an invitation already has, or null while it waits for one. */
internal fun mailRsvpAnswer(status: String): String? = mailRsvpAnswers.firstOrNull { it.second == status }?.first

/** An invitation in an email, answered in place. */
@Composable
internal fun MailInvitation(session: PageSession, source: MailBridgeSource, message: JSONObject) {
    val invite = message.mailInvitation() ?: return
    val uid = invite.text("uid")
    val date = session.copy::date
    val actions = rememberActions()
    var answer by remember(source.base, message.id, uid) { mutableStateOf(mailRsvpAnswer(invite.text("status"))) }
    var result by remember(source.base, message.id, uid) { mutableStateOf<JSONObject?>(null) }
    fun respond(choice: String) = actions.submitRecovering(choice, {
        session.mailFailure(it, "calendar.rsvpFailed")
    }) {
        result = source.post("calendar-rsvp", JSONObject().put("messageId", message.id).put("inviteUid", uid)
            .put("response", choice))
        answer = choice
    }
    NessieInset {
        NessieCardHeader(invite.text("summary"), eyebrow = session.mail("calendar.inviteLabel"))
        MailLine(listOf("startsAt", "endsAt").map { date(invite.text(it)) }
            .filter(String::isNotBlank).joinToString(" – "))
        for (key in listOf("location", "organizer")) {
            val value = invite.text(key)
            if (value.isNotBlank()) MailLine(session.mail("calendar.$key", value))
        }
        NessieButtonRow {
            for ((choice, _) in mailRsvpAnswers) {
                val given = answer == choice
                NessieButton(session.mail("calendar.rsvp.$choice"), { respond(choice) },
                    Modifier.semantics { selected = given }, size = NessieButtonSize.Compact,
                    variant = if (given) NessieButtonVariant.Primary else NessieButtonVariant.Secondary,
                    isLoading = actions.busy == choice, enabled = actions.busy == null)
            }
        }
        actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        val via = result?.text("dispatchedVia").orEmpty()
        if (via.isNotEmpty()) MailLine(session.mail("calendar.rsvpSent", via))
        val conflicts = result?.rows("conflicts").orEmpty()
        if (conflicts.isNotEmpty()) {
            NessieNotice(conflicts.joinToString("\n") { it.text("title") + " (" + date(it.text("start")) + ")" },
                title = session.mail("calendar.conflictsHeading", conflicts.size.toString()), tone = NessieTone.Warning)
        }
    }
}

/** A small line about an email: a place, a person, a note. */
@Composable
internal fun MailLine(text: String) {
    NessieText(text, role = NessieTextRole.Caption, color = NessieColorRole.InkMuted, selectable = true)
}

private fun bareMessageId(value: String) = value.trim('<', '>', ' ')

/**
 * The email a delivery report is about, to be written once more. Only the original says what it was: the report's
 * own text is the mail server's and must not go to anyone.
 */
internal fun mailResend(report: JSONObject, conversation: List<JSONObject>): MailLink {
    val name = bareMessageId(report.text("originalMessageId"))
    val original = conversation.firstOrNull { name.isNotEmpty() && bareMessageId(it.text("messageId")) == name }
    val recipient = report.text("finalRecipient").ifBlank {
        original?.optJSONArray("to").mailAddresses().firstOrNull().orEmpty()
    }
    return MailLink(recipient, original?.text("subject").orEmpty(), original?.mailPlainText().orEmpty())
}

/** A mail server's word that an email never arrived, with a way to write to the right address. */
@Composable
internal fun MailDeliveryFailure(session: PageSession, message: JSONObject, resend: (JSONObject) -> Unit) {
    val report = message.mailDeliveryReport() ?: return
    val recipient = report.text("finalRecipient")
    val details = listOf(
        if (recipient.isBlank()) "" else session.copy("Recipient") + ": " + recipient,
        report.text("diagnostic"), report.text("status"),
    )
    NessieNotice(details.filter(String::isNotBlank).joinToString("\n"), title = session.copy("Delivery failed"),
        tone = NessieTone.Danger) {
        NessieLink(session.copy("Edit & Resend"), { resend(report) })
    }
}
