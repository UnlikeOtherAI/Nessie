package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private enum class AdminAgentMailVerb(val address: String, val destructive: Boolean) {
    Spam("spam", true), Block("block", true), Restore("restore", false), Release("release", false);

    fun label(session: AdminSession): String = when (this) {
        Spam -> session.adminText("agents.mailbox.markSpam")
        Block -> session.adminText("agents.mailbox.block")
        Restore -> session.adminText("agents.mailbox.restore")
        Release -> session.adminText("agents.mailbox.release")
    }

    fun done(session: AdminSession): String = when (this) {
        Spam -> session.adminText("agents.mailbox.markedSpam")
        Block -> session.adminText("agents.mailbox.blocked")
        Restore -> session.adminText("agents.mailbox.restored")
        Release -> session.adminText("agents.mailbox.released")
    }

    companion object {
        /** What may be done about a message, by where it is kept. */
        fun of(folder: String): List<AdminAgentMailVerb> = when (folder) {
            "inbox" -> listOf(Spam, Block)
            "quarantine" -> listOf(Release, Spam, Block)
            "spam" -> listOf(Restore, Block)
            else -> emptyList()
        }
    }
}

/** One conversation, a message at a time, with what may be done about the message. */
@Composable
internal fun AdminAgentMailThread(
    session: AdminSession, mailbox: JSONObject, folder: AdminAgentMailFolder, conversation: String,
    /** The message to show first, or empty for the newest. */
    first: String,
    onSubject: (String) -> Unit, finished: (String) -> Unit,
) {
    val actions = rememberAdminAgentActions(session)
    val base = adminAgentMailboxPath(mailbox.text("agentId"))
    var chosen by remember(conversation) { mutableStateOf(first) }
    AdminAgentLoad(
        session,
        AdminAgentPath.query(
            "$base/conversations/" + segment(conversation) + "/messages", "filter" to folder.address,
        ),
        failure = session.adminText("agents.mailbox.conversationFailed"),
    ) { answer ->
        val messages = answer.rows("data")
        val message = messages.firstOrNull { it.id == chosen } ?: messages.lastOrNull()
        if (message == null) {
            NessieEmptyState(session.adminText("agents.mailbox.selectConversation"), icon = NessieIconName.Mail)
        } else AdminAgentStack {
            val subject = adminAgentMailSubject(session, message)
            LaunchedEffect(subject) { onSubject(subject) }
            if (messages.size > 1) AdminAgentField(session.adminText("mailConnections.mail.conversation")) {
                NessieSelect(
                    session.adminText("mailConnections.mail.conversation"), message.id, { chosen = it },
                    options = messages.reversed().map {
                        NessieOption(
                            it.id, it.text("fromName").ifEmpty { it.text("fromAddress") },
                            detail = session.agentWords.date(it.text("occurredAt")),
                        )
                    },
                    enabled = actions.busy == null,
                )
            }
            MessageReader(session, message)
            if (actions.problem != null) AdminAgentNote(
                session.adminText("agents.mailbox.actionFailed"), tone = NessieTone.Danger,
                onDismiss = { actions.clear() },
            )
            if (message.text("direction") == "inbound" && mailbox.optBoolean("canManage")) {
                for (verb in AdminAgentMailVerb.of(message.text("folder"))) key(verb) {
                    AdminAgentButton(
                        verb.label(session), destructive = verb.destructive, busy = actions.busy == verb.address,
                        enabled = actions.busy == null,
                    ) {
                        actions.run(verb.address) {
                            session.post("$base/messages/" + segment(message.id) + "/" + verb.address)
                            finished(verb.done(session))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MessageReader(session: AdminSession, message: JSONObject) {
    val inbound = message.text("direction") == "inbound"
    val address = message.text("fromAddress")
    val given = if (inbound) message.text("fromName") else ""
    val addresses = message.agentTexts("toAddresses").joinToString(", ")
    NessieSection {
        NessieListRow(
            if (inbound) given.ifEmpty { address }
            else session.adminText("mailConnections.mail.youAddress", "address" to address),
            subtitle = agentJoined(
                if (given.isEmpty()) null else address,
                session.adminText("mailConnections.mail.toAddresses", "addresses" to addresses), separator = "\n",
            ),
            meta = session.agentWords.date(message.text("occurredAt")),
            leading = NessieRowLeading.Icon(NessieIconName.Person), subtitleLines = 8,
        )
    }
    delivery(session, message.text("deliveryState"))?.let { AdminAgentNote(it, tone = NessieTone.Warning) }
    if (inbound) {
        held(session, message.text("holdReason"))?.let { AdminAgentNote(it, tone = NessieTone.Warning) }
        val expires = session.agentWords.date(message.text("spamExpiresAt"))
        if (expires.isNotEmpty()) {
            AdminAgentLine(session.adminText("agents.mailbox.spamExpires", "date" to expires))
        }
    }
    key(message.id) { MessageBody(session, message, inbound) }
}

/** What a message says, with its files. A sender's own pictures wait until the reader asks for them. */
@Composable
private fun MessageBody(session: AdminSession, message: JSONObject, inbound: Boolean) {
    val html = message.text("htmlBody")
    val work = rememberActions()
    val save = rememberMailFileSaver(session.page, work)
    NessiePageMargin {
        AdminAgentStack {
            if (html.isEmpty()) PlainMailReading(session.page, message.text("textBody"), onCompose = null)
            else MailReading(
                session.page, html, message.id, blocked = "data-blocked-src=" in html, onCompose = null,
                trusted = !inbound,
            )
            for (file in message.rows("attachments")) key(file.id) {
                PageAttachment(
                    session.page, work, file.text("filename"), "/api/attachments/" + segment(file.id),
                    file.attachmentContentType(), save, sizeBytes = file.optLong("sizeBytes", -1),
                )
            }
            work.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        }
    }
}

/** Mail that arrived, or was simply sent, needs no words. */
private fun delivery(session: AdminSession, state: String): String? = when (state) {
    "queued" -> session.adminText("mailConnections.mail.deliveryQueued")
    "sending" -> session.adminText("mailConnections.mail.deliverySending")
    "bounced" -> session.adminText("mailConnections.mail.deliveryBounced")
    "complained" -> session.adminText("mailConnections.mail.deliveryComplained")
    "delivery_unknown" -> session.adminText("mailConnections.mail.deliveryUnknown")
    else -> null
}

private fun held(session: AdminSession, reason: String): String? = when (reason) {
    "malware" -> session.adminText("agents.mailbox.holdReason.malware")
    "authentication_failed" -> session.adminText("agents.mailbox.holdReason.authentication_failed")
    "provider_spam" -> session.adminText("agents.mailbox.holdReason.provider_spam")
    "user_marked" -> session.adminText("agents.mailbox.holdReason.user_marked")
    "sender_not_allowed" -> session.adminText("agents.mailbox.holdReason.sender_not_allowed")
    "sender_unverified" -> session.adminText("agents.mailbox.holdReason.sender_unverified")
    "blocked_sender" -> session.adminText("agents.mailbox.holdReason.blocked_sender")
    "rate_limited" -> session.adminText("agents.mailbox.holdReason.rate_limited")
    "prompt_injection" -> session.adminText("agents.mailbox.holdReason.prompt_injection")
    "too_long_to_screen" -> session.adminText("agents.mailbox.holdReason.too_long_to_screen")
    else -> null
}
