package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

internal fun adminAgentMailboxPath(agentId: String): String =
    "/api/v1/comms/agents/" + segment(agentId) + "/mailbox"

/** The mail an agent received and sent, and what was held back from it. */
@Composable
internal fun AdminAgentMailbox(session: AdminSession, agentId: String) {
    var version by remember { mutableIntStateOf(0) }
    val name by produceState("", session, agentId) {
        value = try {
            AdminAgentRecord(session.get(AdminAgentPath.agent(agentId))).name
        } catch (gone: CancellationException) {
            throw gone
        } catch (_: Exception) {
            ""
        }
    }
    val title = session.adminText(
        "agents.mailbox.title", "name" to name.ifEmpty { session.adminText("agents.detail.title") },
    )
    val refused = session.adminText("agents.mailbox.loadFailed")
    AdminScreen(session.page, title, onRefresh = { version++ }) {
        AdminAgentLoad(session, adminAgentMailboxPath(agentId), version, failure = refused) { answer ->
            val mailbox = answer.optJSONObject("data")
            AdminAgentStack {
                when {
                    mailbox == null -> {
                        AdminAgentNote(session.adminText("agents.mailbox.noAddressHelp"))
                        NessieSection {
                            NessieListRow(
                                session.adminText("agents.mailbox.openAccess"),
                                leading = NessieRowLeading.Icon(NessieIconName.Key),
                                accessory = NessieRowAccessory.Chevron,
                                onClick = { session.open("/admin/agents/" + segment(agentId) + "?tab=access") },
                            )
                        }
                    }
                    mailbox.text("agentId") == agentId -> MailboxView(session, mailbox, version)
                    else -> NessieEmptyState(refused, icon = NessieIconName.Mail)
                }
            }
        }
    }
}

internal enum class AdminAgentMailFolder(val address: String) {
    Inbox("inbox"), Sent("sent"), Quarantine("quarantine"), Spam("spam");

    /** Mail the agent never sees, deleted after a week. */
    val held: Boolean get() = this == Quarantine || this == Spam

    fun title(session: AdminSession): String = when (this) {
        Inbox -> session.adminText("agents.mailbox.inbox")
        Sent -> session.adminText("agents.mailbox.sent")
        Quarantine -> session.adminText("agents.mailbox.quarantine")
        Spam -> session.adminText("agents.mailbox.spam")
    }
}

/** The conversation being read, and the message to show first, or empty for the newest. */
private class AdminAgentMailReading(val conversation: String, val message: String, val subject: String)

internal fun adminAgentMailSubject(session: AdminSession, row: JSONObject): String =
    row.text("subject").ifEmpty { session.adminText("mailConnections.mail.noSubject") }

@Composable
private fun MailboxView(session: AdminSession, mailbox: JSONObject, refresh: Int) {
    val asked = session.query["q"].orEmpty().trim()
    var folder by remember {
        val wanted = session.query["mailboxFilter"]
        mutableStateOf(
            AdminAgentMailFolder.entries.firstOrNull { it.address == wanted } ?: AdminAgentMailFolder.Inbox,
        )
    }
    var typed by remember { mutableStateOf(asked) }
    var query by remember { mutableStateOf(asked) }
    var notice by remember { mutableStateOf<String?>(null) }
    var version by remember { mutableIntStateOf(0) }
    var reading by remember {
        val conversation = session.query["conversation"].orEmpty()
        mutableStateOf(
            if (conversation.isEmpty()) null
            else AdminAgentMailReading(conversation, session.query["message"].orEmpty(), ""),
        )
    }
    val read: (AdminAgentMailReading) -> Unit = {
        notice = null
        reading = it
    }
    NessieSection {
        NessieListRow(
            mailbox.text("address"),
            subtitle = if (mailbox.optBoolean("enabled")) null else session.adminText("agents.email.disabledHelp"),
            leading = NessieRowLeading.Icon(NessieIconName.Mail), subtitleLines = 4,
        )
    }
    val strip = session.adminText("agents.mailbox.filter")
    NessieTabStrip(
        folder,
        { next ->
            if (next != folder) {
                folder = next
                typed = ""
                query = ""
                notice = null
            }
        },
        AdminAgentMailFolder.entries.map { NessieTab(it, it.title(session)) },
        Modifier.semantics { contentDescription = strip },
    )
    notice?.let { AdminAgentNote(it, tone = NessieTone.Success, onDismiss = { notice = null }) }
    if (folder.held) {
        AdminAgentLine(
            if (folder == AdminAgentMailFolder.Spam) session.adminText("agents.mailbox.spamRetention")
            else session.adminText("agents.mailbox.quarantineRetention"),
        )
    } else {
        NessiePageMargin {
            NessieSearchField(
                typed,
                {
                    typed = it
                    if (it.isEmpty()) query = ""
                },
                placeholder = session.adminText("agents.mailbox.search"),
                onSubmit = {
                    notice = null
                    query = typed.trim()
                },
            )
        }
    }
    val base = adminAgentMailboxPath(mailbox.text("agentId"))
    if (query.isEmpty() || folder.held) Conversations(session, base, folder, version + refresh, read)
    else SearchResults(session, base, query, version + refresh, read)

    var subject by remember(reading) { mutableStateOf(reading?.subject.orEmpty()) }
    NessieSheet(
        subject.ifEmpty { session.adminText("mailConnections.mail.conversation") }, reading != null,
        { reading = null }, size = NessieSheetSize.Large,
    ) {
        reading?.let { open ->
            AdminAgentMailThread(
                session, mailbox, folder, open.conversation, open.message, onSubject = { subject = it },
            ) { words ->
                reading = null
                notice = words
                version++
            }
        }
    }
}

@Composable
private fun Conversations(
    session: AdminSession, base: String, folder: AdminAgentMailFolder, version: Int,
    read: (AdminAgentMailReading) -> Unit,
) {
    val words = session.agentWords
    AdminAgentFeed(
        session, AdminAgentPath.query("$base/conversations", "filter" to folder.address), version,
        failure = session.adminText("agents.mailbox.loadFailed"),
    ) { rows ->
        if (rows.isEmpty()) {
            NessieEmptyState(session.adminText("agents.mailbox.noConversations"), icon = NessieIconName.Mail)
        } else {
            NessieSection {
                for (row in rows) key(row.id) {
                    val subject = adminAgentMailSubject(session, row)
                    val count = words.number(row.agentWhole("messageCount"))
                    val facts = agentJoined(
                        session.adminText("mailConnections.mail.messageCount", "count" to count),
                        if (row.optBoolean("awaitingApproval")) {
                            session.adminText("mailConnections.mail.awaitingApproval")
                        } else null,
                        if (row.optBoolean("hasBounce")) session.adminText("mailConnections.mail.deliveryProblem")
                        else null,
                    )
                    NessieListRow(
                        subject,
                        subtitle = agentJoined(
                            words.list(row.agentTexts("participants")), row.text("snippet"), facts,
                            separator = "\n",
                        ),
                        meta = words.date(row.text("lastMessageAt")),
                        leading = NessieRowLeading.Icon(NessieIconName.Conversations),
                        accessory = NessieRowAccessory.Chevron, subtitleLines = 5,
                        onClick = { read(AdminAgentMailReading(row.id, "", subject)) },
                    )
                }
            }
        }
    }
}

@Composable
private fun SearchResults(
    session: AdminSession, base: String, query: String, version: Int, read: (AdminAgentMailReading) -> Unit,
) {
    AdminAgentLoad(
        session, AdminAgentPath.query("$base/search", "q" to query), version,
        failure = session.adminText("agents.mailbox.searchFailed"),
    ) { answer ->
        val rows = answer.obj("data").rows("results")
        if (rows.isEmpty()) {
            NessieEmptyState(session.adminText("agents.mailbox.noResults"), icon = NessieIconName.Search)
        } else {
            NessieSection {
                for (row in rows) key(row.text("messageId")) {
                    val subject = adminAgentMailSubject(session, row)
                    NessieListRow(
                        subject, subtitle = row.text("snippet"),
                        meta = session.agentWords.date(row.text("occurredAt")),
                        leading = NessieRowLeading.Icon(NessieIconName.Mail),
                        accessory = NessieRowAccessory.Chevron, subtitleLines = 3,
                        onClick = {
                            read(AdminAgentMailReading(row.text("conversationId"), row.text("messageId"), subject))
                        },
                    )
                }
            }
        }
    }
}
