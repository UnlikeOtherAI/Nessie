package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import org.json.JSONObject
import works.nessie.ui.*

internal fun formattedMailTool(tool: String) =
    tool in setOf("gmail_draft_send", "mailbox_send", "email_subscribers_send")

/** All recipients and the exact frozen content must be visible, including the
 * less common Bcc, covered messages and material from outside the mailbox. */
@Composable
internal fun FrozenMail(
    session: PageSession, draft: JSONObject, formatted: Boolean, onRendered: (() -> Unit)? = null,
) {
    val t = session.copy
    val covered = draft.rows("coveredEmails")
    val reference = draft.optJSONObject("replyReference")
    if (covered.isNotEmpty()) {
        NessieText(t("%@ selected emails", covered.size), role = NessieTextRole.LabelStrong)
        for (mail in covered) {
            val details = listOfNotNull(t.date(mail.text("occurredAt")),
                t("Replying to this email").takeIf { mail.optBoolean("replyTarget") })
            FrozenMailField(mail.text("subject"), details.filter(String::isNotBlank).joinToString(" · "))
        }
    } else if (reference != null) {
        FrozenMailField(t("%@ selected emails", reference.optInt("coveredCount")), t.date(reference.text("occurredAt")))
    }
    FrozenMailField(t("From"), draft.text("mailboxAddress"))
    for ((label, field) in listOf("To" to "to", "Cc" to "cc", "Bcc" to "bcc")) {
        val addresses = draft.cardStrings(field)
        if (addresses.isNotEmpty()) FrozenMailField(t(label), addresses.joinToString(", "))
    }
    FrozenMailField(t("Subject"), draft.text("subject"))
    NessieDivider()
    // Remote images stay blocked (reveal off) until the person allows them, exactly as the old preview.
    if (formatted) NativeEmailBody(session, draft.text("html"), onRendered = onRendered)
    else NessieText(draft.text("text"), selectable = true)
    FrozenMailFiles(session, draft.rows("attachments"))
    val disclosures = draft.cardStrings("externalDisclosureSources").filter(String::isNotBlank)
    if (disclosures.isNotEmpty()) {
        NessieText(
            t("This reply also used material the mailbox owner cannot access:"), role = NessieTextRole.BodyStrong,
        )
        for (source in disclosures) NessieText(source, selectable = true)
    }
}

/** Whoever approves an email may open what leaves with it first. */
@Composable
private fun FrozenMailFiles(session: PageSession, files: List<JSONObject>) {
    if (files.isEmpty()) return
    val actions = rememberActions()
    val save = rememberMailFileSaver(session, actions)
    for (file in files) {
        val name = file.text("name").ifBlank { file.text("filename") }
        val path = file.text("downloadUrl")
        if (name.isBlank()) continue
        if (path.startsWith("/api/attachments/")) key(file.id) {
            PageAttachment(session, actions, name, path, file.attachmentContentType(), save,
                sizeBytes = file.optLong("sizeBytes", -1))
        } else NessieAttachmentPill(name)
    }
    actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
}

@Composable
private fun FrozenMailField(title: String, text: String) {
    NessieListRow(title, subtitle = text, titleLines = Int.MAX_VALUE, subtitleLines = Int.MAX_VALUE)
}
