package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import org.json.JSONObject
import works.nessie.ui.*

/** One file of a message, as its actions name it. */
internal data class MailFile(
    val message: String, val index: Int, val name: String, val mime: String, val bytes: Long,
) {
    /** Finance reads PDFs and pictures. The server says when one is too large. */
    val finance: Boolean get() = mime == "application/pdf" || mime.startsWith("image/")
}

internal fun JSONObject.mailFiles(): List<MailFile> = rows("attachments").mapIndexed { index, file ->
    MailFile(id, file.optInt("index", index), file.text("filename").ifEmpty { file.text("name") },
        file.attachmentContentType().substringBefore(';').trim().lowercase(), file.optLong("sizeBytes", -1))
}

/** What can be done with one message of a conversation. */
internal class MailMessageActions(
    val answer: (message: JSONObject, mode: String) -> Unit,
    val write: (message: JSONObject, MailLink) -> Unit,
    val resend: (message: JSONObject, report: JSONObject) -> Unit,
    val save: (MailFile) -> Unit,
    val sendToFinance: (MailFile) -> Unit,
    val download: (path: String, name: String) -> Unit,
)

/** Two recipients are named; of more, the first and how many others. */
internal fun mailPeople(people: List<String>): String =
    if (people.size <= 2) people.joinToString(", ") else people.first() + ", +" + (people.size - 1)

private fun JSONObject.people(field: String) = optJSONArray(field)?.cardStrings().orEmpty().filter(String::isNotBlank)

/** One message as it is read: who wrote it and to whom, what it says, what came with it, and the answers to it. */
@Composable
internal fun MailMessageCard(
    session: PageSession, source: MailBridgeSource, message: JSONObject, isOwn: Boolean, isExternal: Boolean,
    answersMore: Boolean, work: PageActions, actions: MailMessageActions,
) {
    NessieDivider()
    NessiePageMargin {
        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
            MailMessageHeader(session, message, isExternal)
            MailDeliveryFailure(session, message) { actions.resend(message, it) }
            MailInvitation(session, source, message)
            val write: (MailLink) -> Unit = { actions.write(message, it) }
            if (message.text("bodyFormat") == "html") {
                MailReading(session, message.text("body"), message.id, message.optBoolean("blockedRemoteContent"),
                    write, trusted = isOwn)
            } else PlainMailReading(session, message.text("body"), write)
            MailMessageFiles(session, source, message, work, actions)
            NessieButtonRow {
                NessieButton(session.mail("compose.reply"), { actions.answer(message, "reply") },
                    icon = NessieIconName.Reply, size = NessieButtonSize.Compact)
                if (answersMore) {
                    NessieButton(session.mail("compose.replyAll"), { actions.answer(message, "replyAll") },
                        icon = NessieIconName.Reply, size = NessieButtonSize.Compact)
                }
                NessieButton(session.mail("compose.forward"), { actions.answer(message, "forward") },
                    icon = NessieIconName.ForwardMail, size = NessieButtonSize.Compact)
            }
        }
    }
}

@Composable
private fun MailMessageHeader(session: PageSession, message: JSONObject, isExternal: Boolean) {
    var detailed by remember(message.id) { mutableStateOf(false) }
    val from = message.text("from")
    val address = mailAddress(from)
    val name = mailAddressName(from).ifEmpty { address }.ifEmpty { session.mail("compose.unknownSender") }
    val you = session.mail("compose.you")
    Row(
        Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        verticalAlignment = Alignment.Top,
    ) {
        NessieAvatar(name, size = NessieAvatarSize.Sm)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(NessieSpace.s2)) {
            NessieText(name, role = NessieTextRole.LabelStrong, selectable = true)
            if (address.isNotEmpty() && address != name) MailLine(address)
        }
        NessieText(session.copy.date(message.text("receivedAt")), Modifier.weight(1f, fill = false),
            role = NessieTextRole.Caption, color = NessieColorRole.InkMuted, textAlign = TextAlign.End)
    }
    if (isExternal) NessiePill(session.mail("compose.externalSender"), tone = NessieTone.Warning)
    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s2)) {
        fun people(field: String) = message.people(field).let {
            if (detailed) it.joinToString(", ") else mailPeople(it)
        }
        if (detailed) MailLine(session.mail("compose.from") + ": " + from.ifEmpty { name })
        MailLine(session.mail("compose.to") + ": " + people("to").ifEmpty { you })
        people("cc").takeIf(String::isNotEmpty)?.let { MailLine(session.copy("Cc") + ": " + it) }
        if (detailed) {
            message.text("replyTo").takeIf(String::isNotEmpty)?.let { MailLine(session.copy("Reply-To") + ": " + it) }
            message.text("arrivedAt").takeIf(String::isNotEmpty)?.let {
                MailLine(session.copy("Date") + ": " + session.copy.date(it))
            }
        }
        NessieLink(session.copy(if (detailed) "Hide details" else "Details"), { detailed = !detailed })
    }
}

/** What came with a message: each file opens in place, can be kept, saved to Documents or sent to Finance. */
@Composable
private fun MailMessageFiles(
    session: PageSession, source: MailBridgeSource, message: JSONObject, work: PageActions, actions: MailMessageActions,
) {
    val base = source.base + "/messages/" + segment(message.id)
    val files = message.mailFiles().filter { it.name.isNotEmpty() }
    if (files.size > 1) {
        val zip = message.text("downloadZipPath").takeIf { it.startsWith("$base/") }
            ?: source.path("$base/attachments.zip")
        NessieButton(session.mail("attachments.downloadAllZip"), { actions.download(zip, "attachments.zip") },
            icon = NessieIconName.FileArchive, size = NessieButtonSize.Compact, enabled = work.busy == null)
    }
    for (file in files) key(message.id, file.index) {
        PageAttachment(session, work, file.name, source.path("$base/attachments/${file.index}"), file.mime,
            actions.download, sizeBytes = file.bytes)
        NessieButtonRow {
            NessieButton(session.mail("attachments.saveToDocs"), { actions.save(file) },
                size = NessieButtonSize.Compact, enabled = work.busy == null)
            if (file.finance) {
                NessieButton(session.mail("bridges.sendToFinance"), { actions.sendToFinance(file) },
                    size = NessieButtonSize.Compact, enabled = work.busy == null)
            }
        }
    }
}
