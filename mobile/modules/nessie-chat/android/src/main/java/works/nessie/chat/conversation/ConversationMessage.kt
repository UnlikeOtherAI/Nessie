package works.nessie.chat

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ConversationMessage(
    session: PageSession,
    route: ConversationRoute,
    channel: JSONObject,
    agents: List<JSONObject>,
    people: Map<String, JSONObject>,
    message: JSONObject,
    highlight: Boolean,
    onRefresh: () -> Unit,
    onReact: (String) -> Unit,
    onChooseReaction: () -> Unit,
    onCopy: (String) -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onUnread: () -> Unit,
    onThoughts: (String) -> Unit,
    /** An older message, not the newest, so long text may fold. */
    older: Boolean = false,
    /** The author's status emoji, set by the person themselves. */
    status: String = "",
    /** A family team, which calls its assistant Nessie. */
    family: Boolean = false,
) {
    val t = session.copy
    val role = message.text("role")
    if (role == "system" && !message.optBoolean("restricted") &&
        message.obj("metadata").text("channelAccess") in channelAccessEvents
    ) {
        ConversationAccessNotice(session, route, channel, message, onRefresh)
        return
    }
    if (role == "system") {
        val event = message.obj("metadata").obj("ticketWorkEvent")
        val label = when (event.text("kind")) {
            "woken" -> "Work resumed"
            "stopped" -> "Work stopped"
            "document_woken" -> "Work resumed by a document change"
            "reminder_cancelled" -> "Reminder cancelled"
            else -> return
        }
        NessieListRow(t(label), subtitle = event.text("summary"))
        return
    }
    val agent = agents.firstOrNull { it.id == message.text("agentId") }
    val author = message.obj("author")
    val webhook = message.webhookSender()
    // A family calls its assistant Nessie, whatever name the message or its record carries (`assistant-name.ts`).
    val familyAssistant = agent?.takeIf {
        family && role == "assistant" && it.text("agentKind") == "personal_assistant"
    }
    // An assistant standing in this room for one person, named as the room names it.
    val principal = message.text("onBehalfOfUserId")
    val presence = if (role != "assistant" || principal.isEmpty()) null
        else channel.rows("personalAssistantPresences").firstOrNull {
            it.text("agentId") == message.text("agentId") && it.text("principalUserId") == principal
        }
    val presenceName = if (presence == null) ""
        else if (principal == session.route.user) t("Personal Assistant") else presence.text("displayName")
    val name = if (message.optBoolean("restricted")) t("Member") else webhook.ifEmpty { message.smsSender() }
        .ifEmpty { familyAssistant?.conversationLabel().orEmpty() }.ifEmpty { presenceName }
        .ifEmpty { author.conversationLabel() }.ifEmpty { agent?.conversationLabel().orEmpty() }
        .ifEmpty { t(if (role == "assistant") "Assistant" else "Member") }
    val ticketCard = conversationTicketCanDelete(channel, message)
    val mine = message.text("userId") == session.route.user || author.id == session.route.user
    val readable = !message.optBoolean("restricted") && message.text("deletedAt").isEmpty()
    val canPost = channel.optBoolean("viewerCanPost", true)
    val canReply = readable && canPost && route.root.isEmpty() && !message.optBoolean("requiresConfirmation")
    val reply = {
        ConversationArrival.expect(message.id)
        session.open("${route.threadPath}/replies/${segment(message.id)}")
    }
    var showAuthor by remember(message.id) { mutableStateOf(false) }
    var showReactors by remember(message.id) { mutableStateOf(false) }
    var ticket by remember(message.id) { mutableStateOf(false) }
    val menu = if (!readable) emptyList() else listOf(buildList {
        if (canReply) add(NessieMenuItem(t("Reply in thread"), NessieIconName.Reply, onClick = reply))
        if (canPost) add(NessieMenuItem(t("Reaction"), NessieIconName.Smile, onClick = onChooseReaction))
        val content = t.messageText(message)
        val run = message.obj("metadata").text("postedByRunId")
        if (run.isNotEmpty()) add(NessieMenuItem(t("Thought process"), NessieIconName.Brain) { onThoughts(run) })
        if (message.rows("reactions").isNotEmpty()) add(NessieMenuItem(t("Who reacted")) { showReactors = true })
        if (content.isNotEmpty()) add(NessieMenuItem(t("Copy text"), NessieIconName.Copy) { onCopy(content) })
        val scope = session.route
        // The configured web address stands in when no page handed over its own sign-in address.
        val entry = scope.messageLinkEntry.ifBlank { scope.adminOrigin.removeSuffix("/") + "/login" }
        messageLink(entry, scope.organization, scope.team, channel.id, message.text("threadId"),
            message.text("rootMessageId"), message.id)?.let { url ->
            add(NessieMenuItem(t("Copy link to message"), NessieIconName.Link) { onCopy(url) })
        }
        add(NessieMenuItem(t("Mark unread"), NessieIconName.Dot, onClick = onUnread))
        if (canPost) add(NessieMenuItem(t("Create ticket"), NessieIconName.Ticket, onClick = { ticket = true }))
        if (mine && role == "user" && canPost && !message.optBoolean("requiresConfirmation")) {
            add(NessieMenuItem(t("Edit message"), NessieIconName.Pencil, onClick = onEdit))
        }
        if (canPost && (mine || ticketCard)) {
            add(NessieMenuItem(t("Delete message"), NessieIconName.Trash, destructive = true, onClick = onDelete))
        }
    })
    val reactions = if (readable) message.rows("reactions").filter { it.text("emoji").isNotEmpty() }
        .groupBy { it.text("emoji") }.map { (emoji, entries) ->
            NessieReaction(emoji, entries.size, entries.any { it.text("userId") == session.route.user })
        } else emptyList()
    val side = transcriptSide(channel, mine && role == "user")
    NessieMessageRow(
        if (status.isEmpty() || webhook.isNotEmpty()) name else "$name $status", t.clock(message.transcriptTime()),
        {
            if (readable) NessiePressable({ showAuthor = true }) {
                TranscriptAvatar(session, name, if (role == "assistant") agent else author, role == "assistant", message.text("userId"))
            } else NessieAvatar(t("Member"))
        },
        text = if (message.optBoolean("restricted") || readable) null else t("Message deleted"),
        tag = when {
            !readable -> null
            webhook.isNotEmpty() -> t("webhook")
            role == "assistant" && channel.text("type") != "dm" -> t("agent")
            role == "user" && people[message.text("userId").ifEmpty { author.id }]?.optBoolean("guest") == true -> t("guest")
            else -> null
        },
        note = if (!readable) null else watchNote(t, message).ifEmpty {
            if (message.text("editedAt").isNotEmpty()) t("(edited)") else ""
        }.ifEmpty { null },
        isHighlighted = highlight, side = side, menu = menu, onAuthor = if (readable) ({ showAuthor = true }) else null,
    ) {
        if (message.optBoolean("restricted")) {
            // Who cannot reach a reply's sources reads why it is missing, and whom to ask.
            ConversationRestricted(session, message, false, onRefresh)
        } else if (readable) {
            if (conversationCreditRefusal(message)) ConversationCreditNotice(session)
            else if (!conversationCardsReplaceText(message)) TranscriptBubble(side) {
                ConversationFoldingText(session, older) { TranscriptText(session, t.messageText(message)) }
                TranscriptMentions(session, route, channel, message, agents, people)
            }
            ConversationCards(session, message, route.channel, route.thread, onRefresh)
            if (message.optBoolean("restrictedSources")) ConversationRestricted(session, message, true, onRefresh)
            if (message.optBoolean("requiresConfirmation")) ConversationConfirmation(session, message, channel)
            val broadcast = message.obj("metadata").obj("replyBroadcast").text("rootMessageId")
            if (route.root.isEmpty() && broadcast.isNotEmpty()) NessieReplySummary(t("from a thread"), {
                session.open("${route.threadPath}/replies/${segment(broadcast)}")
            })
            if (message.optInt("attachmentCount", -1) != 0) ConversationMessageFiles(session, message)
            if (route.root.isEmpty() && !message.optBoolean("requiresConfirmation") && message.optInt("replyCount") > 0) {
                TranscriptReplies(session, message, reply, agents, people)
            }
            if (reactions.isNotEmpty()) NessieChipStrip(contentPadding = PaddingValues()) {
                for (reaction in reactions) NessieReactionChip(reaction, { if (canPost) onReact(reaction.emoji) },
                    accessibilityLabel = "${t("Reaction")} ${reaction.emoji} ${reaction.count}", isDisabled = !canPost)
            }
        }
    }
    if (showReactors) ConversationReactors(session, message, agents, people) { showReactors = false }
    if (showAuthor) ConversationAuthor(
        session, route, channel, people[author.id] ?: author, agent, name, agents, people, presence, family,
    ) { showAuthor = false }
    if (ticket) NewTicket(session, t.messageText(message)) { ticket = false }
}

/**
 * Where messages stand in bubbles: the reader's own on the right, and with one other in the chat
 * nobody's name, which the screen's title already says.
 */
@Composable
internal fun transcriptSide(channel: JSONObject, isMine: Boolean): NessieMessageSide = when {
    !NessieTheme.look.isOpen -> NessieMessageSide.Row
    isMine -> NessieMessageSide.Mine
    channel.text("type") == "dm" && !channel.optBoolean("isGroupDm") -> NessieMessageSide.Theirs
    else -> NessieMessageSide.TheirsNamed
}

/** The words of a message: in a bubble where the conversation has sides. */
@Composable
internal fun TranscriptBubble(side: NessieMessageSide, content: @Composable () -> Unit) {
    if (side == NessieMessageSide.Row) content() else NessieBubble(side == NessieMessageSide.Mine) { content() }
}

@Composable
internal fun ConversationMessageFiles(session: PageSession, message: JSONObject) {
    val actions = rememberActions()
    val read = readPage(message.id, actions.version) {
        session.page("/api/v1/knowledge/messages/${segment(message.id)}/attachments").rows("data")
    }
    ConversationReadStatus(session, read, actions)
    read.value.orEmpty().forEach { ConversationFile(session, it) }
}

@Composable
internal fun ConversationReply(
    session: PageSession, channel: JSONObject, data: JSONObject, agents: List<JSONObject>,
) {
    val agent = agents.firstOrNull { it.id == data.text("agentId") }
    val name = agent?.conversationLabel()?.ifEmpty { null } ?: session.copy("Assistant")
    val side = transcriptSide(channel, isMine = false)
    NessieMessageRow(name, "", { TranscriptAvatar(session, name, agent, true, "") }, side = side) {
        TranscriptBubble(side) { TranscriptText(session, data.text("content")) }
    }
}

internal fun conversationTicketCanDelete(channel: JSONObject, message: JSONObject): Boolean =
    channel.text("type") == "dm" && !channel.optBoolean("isGroupDm") &&
        channel.optBoolean("viewerCanPost", true) && message.text("role") == "assistant" &&
        message.text("rootMessageId").isEmpty() && message.text("deletedAt").isEmpty() &&
        message.obj("metadata").obj("ticketWorkStarted").text("workId").isNotEmpty()
