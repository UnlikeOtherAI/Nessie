package works.nessie.chat

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** Who wrote a message: an agent with a way to ask it something here, or a person with a way to message them. */
@Composable
internal fun ConversationAuthor(
    session: PageSession, route: ConversationRoute, channel: JSONObject, author: JSONObject, agent: JSONObject?,
    name: String, agents: List<JSONObject>, people: Map<String, JSONObject>,
    /** The room's assistant presence that wrote the message, whose settings stay with its owner. */
    presence: JSONObject? = null,
    family: Boolean = false,
    close: () -> Unit,
) {
    val t = session.copy
    if (presence != null) {
        NessieSheet(t("agentInfo.participantTitle", name), true, close) {
            NessieAvatar(name, size = NessieAvatarSize.Lg)
            NessieText(name, role = NessieTextRole.Heading)
            NessieText(t("Personal Assistant"), color = NessieColorRole.InkMuted)
            NessieText(t("agentInfo.assistantPrivate"), color = NessieColorRole.InkMuted)
        }
        return
    }
    if (agent != null && route.thread.isNotEmpty()) {
        key(session.route.owner, route.thread, agent.id) {
            AgentPanel(session, route.copy(root = ""), channel, agent, name, agents, people,
                rememberActions(), family, close)
        }
        return
    }
    val actions = rememberActions()
    NessieSheet(name, true, close) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        if (agent != null) {
            AuthorAgent(session, channel, agent, close)
            NessieListRow(t("Conversations"), onClick = { openAgentRoom(session, agent, actions, close) })
        } else {
            AuthorPerson(session, author, name)
            if (author.id.isNotEmpty() && author.id != session.route.user) {
                NessieListRow(t("Message"), onClick = {
                    actions.submit(author.id, t("Try again")) {
                        val room = session.post("/api/v1/messaging/dm/${segment(author.id)}", JSONObject())
                        if (room.id.isEmpty()) throw PageFailure("CONVERSATION_UNAVAILABLE")
                        close()
                        session.open("/channels/${segment(room.id)}")
                    }
                })
            }
        }
    }
}

/** An agent's panel: who it is, what was said to and by it in this conversation, and a way to ask it more. */
@Composable
private fun AgentPanel(
    session: PageSession, route: ConversationRoute, channel: JSONObject, agent: JSONObject, name: String,
    agents: List<JSONObject>, people: Map<String, JSONObject>, actions: PageActions,
    family: Boolean, close: () -> Unit,
) {
    val t = session.copy
    var reminders by remember(agent.id) { mutableStateOf(false) }
    NessieSheet(name, true, close, size = NessieSheetSize.Large, scrolls = false) {
        Column(
            Modifier.fillMaxWidth().padding(NessieSpace.s16),
            verticalArrangement = Arrangement.spacedBy(NessieSpace.s8),
        ) {
            actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            Row(horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12)) {
                TranscriptAvatar(session, name, agent, true, "")
                Column(Modifier.weight(1f)) { AuthorAgent(session, channel, agent, close, compact = true) }
            }
            NessieButtonRow {
                AuthorActivity(session, agent, close)
                NessieButton(t("Conversations"), { openAgentRoom(session, agent, actions, close) },
                    size = NessieButtonSize.Compact)
                NessieButton(t("conversation.reminders"), { reminders = !reminders }, size = NessieButtonSize.Compact,
                    variant = if (reminders) NessieButtonVariant.Primary else NessieButtonVariant.Secondary)
            }
        }
        NessieDivider()
        if (reminders) Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            ConversationReminders(session, route)
        } else ConversationAgentFeed(session, route, channel, agent, agents, people, family, Modifier.weight(1f))
        if (channel.optBoolean("viewerCanPost", true)) {
            Column(Modifier.fillMaxWidth().padding(NessieSpace.s8)) {
                AddressedComposer(session, route, channel, agent, actions)
            }
        }
    }
}

private fun openAgentRoom(session: PageSession, agent: JSONObject, actions: PageActions, close: () -> Unit) {
    actions.submit(agent.id, session.copy("Try again")) {
        val room = session.post("/api/v1/messaging/channels/conversations",
            JSONObject().put("agentIds", JSONArray(listOf(agent.id))).put("userIds", JSONArray()))
        if (room.id.isEmpty()) throw PageFailure("CONVERSATION_UNAVAILABLE")
        close()
        session.open("/channels/${segment(room.id)}")
    }
}

@Composable
private fun AuthorActivity(session: PageSession, agent: JSONObject, close: () -> Unit) {
    NessieButton(session.copy("agentInfo.openActivity"), {
        close()
        session.open("/admin/agents/${segment(agent.id)}")
    }, size = NessieButtonSize.Compact)
}

@Composable
private fun AuthorPerson(session: PageSession, person: JSONObject, name: String) {
    val presence = readPage(person.id, 0) {
        session.get("/api/v1/identity/presence").rows("users").firstOrNull { it.text("userId") == person.id }
            ?: JSONObject()
    }.value
    val live = NessiePresence.entries.firstOrNull { it.name.equals(presence?.text("state"), true) }
    NessieAvatar(name, presence = live, size = NessieAvatarSize.Lg)
    val email = person.text("email")
    if (email.isNotEmpty()) NessieText(email, color = NessieColorRole.InkMuted)
    val status = person.obj("activeStatus")
    if (status.optBoolean("activeNow")) {
        NessieText(listOf(status.text("emoji"), status.text("label")).filter { it.isNotEmpty() }.joinToString(" "))
    }
}

@Composable
private fun AuthorAgent(
    session: PageSession, channel: JSONObject, record: JSONObject, close: () -> Unit,
    /** Above a feed: the facts the web's panel keeps in its header, with its buttons drawn by the caller. */
    compact: Boolean = false,
) {
    val t = session.copy
    val actions = rememberActions()
    // The room's directory holds a summary; the prompt and model are on the agent's own record.
    val full = readPage(record.id, actions.version) { session.get("/api/v1/agents/${segment(record.id)}") }
    val agent = full.value ?: record
    listOf(agent.text("role"), if (compact) "" else agent.text("description")).filter { it.isNotEmpty() }
        .forEach { NessieText(it) }
    NessieText(t(when (agent.text("status")) {
        "error" -> "Failed"
        "executing" -> "Running"
        "thinking" -> "Thinking…"
        "waiting_approval", "waiting_input" -> "Waiting for an answer"
        "offline" -> "Offline"
        else -> "Idle"
    }), color = NessieColorRole.InkMuted)
    if (!compact) NessieText(agentOwnership(agent, session.route.user, t), color = NessieColorRole.InkMuted)
    ConversationAgentAvailability(session, agent, channel.text("type") == "dm")
    modelLine(t, agent)?.let { NessieText(it, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted) }
    val prompt = agent.text("systemPrompt")
    if (prompt.isNotEmpty()) {
        NessieText(prompt, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted, maxLines = 3)
    }
    if (!compact) AuthorActivity(session, agent, close)
}

private fun modelLine(t: PageCopy, agent: JSONObject): String? {
    val tier = agent.text("modelTier")
    if (tier in setOf("low", "medium", "high", "xhigh", "max", "ultra")) {
        val level = t("modelTier.$tier")
        val thinking = agent.text("thinking")
        return if (thinking == "quick" || thinking == "deep") t("modelTier.$thinking", level) else level
    }
    return listOf(agent.text("provider"), agent.text("model")).filter { it.isNotEmpty() }
        .joinToString(" / ").ifEmpty { null }
}

/** Sends into this conversation with the agent named, so that it answers. */
@Composable
private fun AddressedComposer(
    session: PageSession, route: ConversationRoute, channel: JSONObject, agent: JSONObject, actions: PageActions,
) {
    val t = session.copy
    val name = agent.conversationLabel()
    var input by remember(agent.id) { mutableStateOf("") }
    var key by remember(agent.id, input) { mutableStateOf(UUID.randomUUID().toString()) }
    var refused by remember(agent.id, input) { mutableStateOf(false) }
    if (refused) NessieNotice(
        t("That looks like it contains a password or key. Remove it, then send again."), tone = NessieTone.Danger)
    NessieComposer(input, { input = it }, t("agentInfo.message", name, channel.conversationLabel()), {
        val text = input.trim()
        if (text.isEmpty()) return@NessieComposer
        if (ChatSecretScan.capture(text) != null) {
            refused = true
            return@NessieComposer
        }
        actions.submit("addressed", t("conversation.couldNotSendMessage")) {
            val content = if (text.contains("@$name", ignoreCase = true)) text else "@$name $text"
            val body = JSONObject().put("content", content).put("clientMessageId", key)
                .put("agentMentions", JSONArray().put(JSONObject().put("type", "agent").put("agentId", agent.id)))
            session.post("/api/v1/messaging/threads/${segment(route.thread)}/messages", body)
            input = ""
        }
    }, isBusy = actions.busy == "addressed", canSend = input.isNotBlank() && actions.busy == null)
}
