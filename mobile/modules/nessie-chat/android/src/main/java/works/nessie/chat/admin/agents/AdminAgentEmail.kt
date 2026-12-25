package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

/** As much as the agent is told to do with its mail. */
private const val LONGEST_MAIL_INSTRUCTIONS = 4000

private fun mailBase(agentId: String): String = "/api/v1/comms/agents/" + segment(agentId)

/** An agent's own mail address: who it hears from, what it does with a message, and how it signs. */
@Composable
internal fun AdminAgentEmail(session: AdminSession, agentId: String) {
    val actions = rememberAdminAgentActions(session)
    AdminAgentLoad(
        session, "/api/v1/comms/agent-email/config", failure = session.adminText("agents.email.loadFailed"),
    ) { config ->
        if (config.obj("data").optBoolean("available")) {
            MailSubscription(session, agentId, actions)
            AdminAgentMailboxLoad(session, agentId, actions.version) { MailSettings(session, agentId, it, actions) }
        } else {
            AdminAgentNote(session.adminText("agents.email.unavailable"))
        }
    }
}

@Composable
private fun MailSubscription(session: AdminSession, agentId: String, actions: AdminAgentActions) {
    val path = mailBase(agentId) + "/email-subscription"
    AdminAgentLoad(session, path, actions.version, quiet = true) { answer ->
        val state = answer.obj("data")
        val on = state.optBoolean("subscribed")
        if (on || state.text("unavailable").isEmpty()) NessieSection {
            NessieSwitchRow(
                session.adminText("agents.email.subscription.label"), on,
                { next ->
                    actions.run("subscribe", session.adminText("agents.email.subscription.failed")) {
                        session.put(path, agentBody("subscribed" to next))
                        actions.refresh()
                    }
                },
                detail = session.adminText("agents.email.subscription.help"), isBusy = actions.busy == "subscribe",
            )
        }
    }
}

/** Reads an agent's mailbox. One the reader may not see answers like one that is not there. */
@Composable
internal fun AdminAgentMailboxLoad(
    session: AdminSession, agentId: String, version: Int = 0, content: @Composable (JSONObject) -> Unit,
) {
    val path = mailBase(agentId) + "/mailbox"
    var attempt by remember(path) { mutableIntStateOf(0) }
    // An absent mailbox is an answer: an empty object stands for it.
    val read = readPage(path, version + attempt) {
        try {
            session.get(path)
        } catch (error: PageFailure) {
            if (error.agentStatus != 404) throw error
            JSONObject()
        }
    }
    val mailbox = read.value
    when {
        mailbox != null && mailbox.length() > 0 -> content(mailbox)
        mailbox != null -> AdminAgentNote(session.adminText("agents.email.noAccess"))
        read.failed -> NessieErrorState(
            session.adminText("agents.email.loadFailed"), layout = NessieStateLayout.Inline, onRetry = { attempt++ },
        )
        else -> NessieSkeleton(count = 3)
    }
}

@Composable
private fun MailSettings(session: AdminSession, agentId: String, mailbox: JSONObject, actions: AdminAgentActions) {
    var signing by remember { mutableStateOf(false) }
    val manages = mailbox.optBoolean("canManage")
    val update: (String, JSONObject, () -> Unit) -> Unit = { id, body, done ->
        actions.run(id, session.adminText("agents.email.updateFailed")) {
            session.patch(mailBase(agentId) + "/mailbox", body)
            done()
            actions.refresh()
        }
    }
    val readOnly = session.adminText("agents.email.readOnly")
    AdminAgentProblem(actions)
    if (mailbox.text("status") == "suspended") {
        AdminAgentNote(session.adminText("agents.email.suspended"), tone = NessieTone.Warning)
    }
    NessieSection {
        val sender = mailbox.text("senderName")
        NessieListRow(
            mailbox.text("address"),
            subtitle = if (sender.isEmpty()) null else session.adminText("agents.email.sendsAs", "name" to sender),
            leading = NessieRowLeading.Icon(NessieIconName.Mail),
        )
        NessieListRow(
            session.adminText("agents.email.openMailbox"), leading = NessieRowLeading.Icon(NessieIconName.Inbox),
            accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/admin/agents/" + segment(agentId) + "/mailbox") },
        )
        NessieSwitchRow(
            session.adminText("agents.email.receive"), mailbox.optBoolean("enabled"),
            { update("enabled", agentBody("enabled" to it)) {} },
            detail = session.adminText("agents.email.receiveHelp"), isBusy = actions.busy == "enabled",
            lockedReason = if (manages) null else readOnly,
        )
        NessieSwitchRow(
            session.adminText("agents.email.canSend"), mailbox.optBoolean("canSend"),
            { update("canSend", agentBody("canSend" to it)) {} },
            detail = session.adminText("agents.email.canSendHelp"), isBusy = actions.busy == "canSend",
            lockedReason = when {
                !manages -> readOnly
                !mailbox.optBoolean("enabled") -> session.adminText("agents.email.disabledHelp")
                else -> null
            },
        )
    }
    if (manages) {
        MailInstructions(session, mailbox.text("incomingInstructions"), actions, update)
        AdminAgentLoad(session, mailBase(agentId) + "/mailbox/senders", actions.version) { answer ->
            val lists = answer.obj("data")
            MailSenders(
                session, agentId, "allowed", session.adminText("agents.email.senders.allowed"),
                session.adminText("agents.email.senders.allowedHelp"), lists.agentTexts("allowed"), actions,
            )
            MailSenders(
                session, agentId, "blocked", session.adminText("agents.email.senders.blocked"),
                session.adminText("agents.email.senders.blockedHelp"), lists.agentTexts("blocked"), actions,
            )
        }
        NessieSection {
            NessieListRow(
                session.adminText("emailSignatures.mailbox.title"),
                leading = NessieRowLeading.Icon(NessieIconName.Pencil), accessory = NessieRowAccessory.Chevron,
                onClick = { signing = true },
            )
        }
    } else {
        AdminAgentNote(readOnly)
    }
    NessieSheet(
        session.adminText("emailSignatures.mailbox.title"), isPresented = signing, onClose = { signing = false },
        size = NessieSheetSize.Large,
    ) {
        AdminAgentSignature(session, mailbox, actions) { update("signature", agentBody("signature" to it)) {} }
    }
}

@Composable
private fun MailInstructions(
    session: AdminSession, saved: String, actions: AdminAgentActions,
    update: (String, JSONObject, () -> Unit) -> Unit,
) {
    var typed by remember { mutableStateOf<String?>(null) }
    val words = typed ?: saved
    AdminAgentField(
        session.adminText("agents.email.instructions"), help = session.adminText("agents.email.instructionsHelp"),
    ) {
        NessieTextArea(
            words, { typed = it.take(LONGEST_MAIL_INSTRUCTIONS) },
            session.adminText("agents.email.instructionsPlaceholder"),
        )
    }
    if (words != saved) {
        AdminAgentButton(
            session.adminText("agents.email.saveInstructions"), variant = NessieButtonVariant.Primary,
            busy = actions.busy == "instructions",
        ) {
            val body = agentBody("incomingInstructions" to words.trim().ifEmpty { null })
            update("instructions", body) { typed = null }
        }
    }
}

/** The addresses an agent always hears from, or never does. */
@Composable
private fun MailSenders(
    session: AdminSession, agentId: String, list: String, title: String, help: String, rules: List<String>,
    actions: AdminAgentActions,
) {
    var typed by remember { mutableStateOf("") }
    fun change(rule: String, remove: Boolean) {
        actions.run(list, session.adminText("agents.email.updateFailed")) {
            val path = mailBase(agentId) + "/mailbox/senders"
            val body = agentBody("list" to list, "rule" to rule)
            try {
                if (remove) session.delete(path, body) else {
                    session.post(path, body)
                    typed = ""
                }
                actions.refresh()
            } catch (error: PageFailure) {
                if (error.agentCode != "INVALID_SENDER") throw error
                actions.fail(list, session.adminText("agents.email.senders.invalid"))
            }
        }
    }
    NessieSection(title = title, footer = help) {
        for (rule in rules) key(rule) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                NessieListRow(rule, Modifier.weight(1f))
                NessieMoreButton(listOf(listOf(NessieMenuItem(
                    session.adminText("agents.email.senders.removeRule", "rule" to rule),
                    icon = NessieIconName.Trash, destructive = true, onClick = { change(rule, remove = true) },
                ))))
            }
        }
        Row(
            Modifier.padding(NessieSpace.s16), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NessieTextField(
                typed, { typed = it }, session.adminText("agents.email.senders.placeholder"), Modifier.weight(1f),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
            )
            NessieButton(
                session.adminText("agents.email.senders.add"), { change(typed.trim(), remove = false) },
                isLoading = actions.busy == list, enabled = typed.isNotBlank() && actions.busy == null,
            )
        }
    }
    AdminAgentProblem(actions, only = list)
}
