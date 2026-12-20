package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.CancellationException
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

internal fun mailRsvpStatus(status: String): String = when (status) {
    "accepted" -> "Accepted"
    "tentative" -> "Tentative"
    "declined" -> "Declined"
    else -> "Needs response"
}

internal fun mailRsvpBody(messageId: String, uid: String, response: String, folder: String?) =
    JSONObject().put("messageId", messageId).put("inviteUid", uid).put("response", response).apply {
        if (!folder.isNullOrBlank()) put("folder", folder)
    }

@Composable
internal fun MailInvitation(
    session: PageSession, endpoint: String, folder: String?, message: JSONObject,
    canRespond: Boolean, actions: PageActions,
) {
    val invite = message.mailInvitation() ?: return
    val uid = invite.text("uid")
    val copy = session.copy
    var result by remember(endpoint, folder, message.id, uid) { mutableStateOf<JSONObject?>(null) }
    var failed by remember(endpoint, folder, message.id, uid) { mutableStateOf(false) }
    val status = result?.text("status").orEmpty().ifBlank { invite.text("status") }
    NessieCard {
        NessieText(invite.text("summary").ifBlank { copy("Calendar invitation") }, role = NessieTextRole.LabelStrong)
        NessiePill(copy(mailRsvpStatus(status)), Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        PageNote(listOf("startsAt", "endsAt").map { copy.date(invite.text(it)) }
            .filter(String::isNotBlank).joinToString(" â€“ "))
        listOf("location", "organizer").map { invite.text(it) }.filter(String::isNotBlank).forEach { PageNote(it) }
        val conflicts = result?.rows("conflicts").orEmpty()
        if (conflicts.isNotEmpty()) {
            NessieNotice(copy("Calendar conflicts"), tone = NessieTone.Warning, content = {
                conflicts.forEach { conflict ->
                    val whenBusy = listOf("start", "end").map { copy.date(conflict.text(it)) }
                        .filter(String::isNotBlank).joinToString(" â€“ ")
                    PageNote(listOf(conflict.text("title"), whenBusy).filter(String::isNotBlank).joinToString(" Â· "))
                }
            })
        }
        if (failed) NessieErrorState(session.mail("mail.rsvpError"), layout = NessieStateLayout.Inline)
        if (canRespond && message.id.isNotBlank()) NessieChipStrip {
            val choices = listOf(
                Triple("Accept", "accept", "accepted"),
                Triple("Tentative", "tentative", "tentative"),
                Triple("Decline", "decline", "declined"),
            )
            choices.forEach { (label, response, selectedStatus) ->
                val respond: (() -> Unit)? = if (actions.busy != null) null else ({
                    failed = false
                    actions.submit("calendar-rsvp", session.mail("mail.rsvpError")) {
                        try {
                            result = session.post("$endpoint/calendar-rsvp",
                                mailRsvpBody(message.id, uid, response, folder))
                        } catch (cancelled: CancellationException) {
                            throw cancelled
                        } catch (_: Exception) {
                            failed = true
                        }
                    }
                })
                NessieChip(copy(label), isSelected = status == selectedStatus, onClick = respond)
            }
        }
    }
}

@Composable
internal fun MailDeliveryFailure(
    session: PageSession, message: JSONObject, canCompose: Boolean, enabled: Boolean, openDraft: (MailLink) -> Unit,
) {
    val report = message.mailDeliveryReport() ?: return
    NessieNotice(
        session.copy("Delivery failed"),
        tone = NessieTone.Danger,
        content = {
            report.text("status").takeIf(String::isNotBlank)?.let { PageNote(it) }
            report.text("finalRecipient").takeIf(String::isNotBlank)?.let {
                NessieValueRow(session.copy("Recipient"), it)
            }
            report.text("diagnostic").takeIf(String::isNotBlank)?.let { NessieText(it, selectable = true) }
            if (canCompose && message.id.isNotBlank()) PageButton(session.copy("Edit & Resend"), enabled) {
                val recipient = report.text("finalRecipient").ifBlank {
                    recipients(message.optJSONArray("to").mailRecipients()).firstOrNull().orEmpty()
                }
                val raw = message.text("body")
                val body = if (message.text("bodyFormat") == "html") {
                    android.text.Html.fromHtml(mailBodyMarkup(raw), android.text.Html.FROM_HTML_MODE_LEGACY).toString()
                } else raw
                openDraft(MailLink(recipient, message.text("subject"), splitQuotedMail(body).first.trim()))
            }
        },
    )
}
