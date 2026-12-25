package works.nessie.chat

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
) {
    val t = session.copy
    val role = message.text("role")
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
    val name = if (message.optBoolean("restricted")) t("Member") else author.conversationLabel().ifEmpty { agent?.conversationLabel().orEmpty() }
        .ifEmpty { t(if (role == "assistant") "Assistant" else "Member") }
    val ticketCard = conversationTicketCanDelete(channel, message)
    val mine = message.text("userId") == session.route.user || author.id == session.route.user
    val readable = !message.optBoolean("restricted") && message.text("deletedAt").isEmpty()
    val canPost = channel.optBoolean("viewerCanPost", true)
    val canReply = readable && canPost && route.root.isEmpty() && !message.optBoolean("requiresConfirmation")
    val reply = { session.open("${route.threadPath}/replies/${segment(message.id)}") }
    var showAuthor by remember(message.id) { mutableStateOf(false) }
    var ticket by remember(message.id) { mutableStateOf(false) }
    val menu = if (!readable) emptyList() else listOf(buildList {
        if (canReply) add(NessieMenuItem(t("Reply in thread"), NessieIconName.Reply, onClick = reply))
        if (canPost) add(NessieMenuItem(t("Reaction"), onClick = onChooseReaction))
        val content = t.messageText(message)
        val run = message.obj("metadata").text("postedByRunId")
        if (run.isNotEmpty()) add(NessieMenuItem(t("Thought process")) { onThoughts(run) })
        if (content.isNotEmpty()) add(NessieMenuItem(t("Copy text"), NessieIconName.Copy) { onCopy(content) })
        val scope = session.route
        messageLink(scope.messageLinkEntry, scope.organization, scope.team, channel.id, message.text("threadId"),
            message.text("rootMessageId"), message.id)?.let { url ->
            add(NessieMenuItem(t("Copy link to message"), NessieIconName.Link) { onCopy(url) })
        }
        add(NessieMenuItem(t("Mark unread"), onClick = onUnread))
        if (canPost) add(NessieMenuItem(t("Create ticket"), onClick = { ticket = true }))
        if (mine && canPost) {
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
        name, t.date(message.transcriptTime()),
        {
            if (readable) NessiePressable({ showAuthor = true }) {
                TranscriptAvatar(session, name, if (role == "assistant") agent else author, role == "assistant", message.text("userId"))
            } else NessieAvatar(t("Member"))
        },
        text = when {
            message.optBoolean("restricted") -> t("Restricted message")
            !readable -> t("Message deleted")
            else -> null
        },
        tag = when {
            !readable -> null
            role == "assistant" && channel.text("type") != "dm" -> t("agent")
            role == "user" && people[message.text("userId").ifEmpty { author.id }]?.optBoolean("guest") == true -> t("guest")
            else -> null
        },
        note = if (readable && message.text("editedAt").isNotEmpty()) t("(edited)") else null,
        isHighlighted = highlight, side = side, menu = menu, onAuthor = if (readable) ({ showAuthor = true }) else null,
    ) {
        if (readable) {
            if (!conversationCardsReplaceText(message)) {
                TranscriptBubble(side) {
                    TranscriptText(session, t.messageText(message))
                    TranscriptMentions(session, route, message, agents, people)
                }
            }
            ConversationCards(session, message, route.channel, route.thread, onRefresh)
            if (message.optBoolean("requiresConfirmation") || message.optBoolean("restrictedSources")) {
                val root = message.text("rootMessageId").ifEmpty { message.id }
                val parts = listOf(route.channel, route.thread, root, message.id)
                if (parts.all { cardUuid.matches(it) }) {
                    NessieLink(t("Open conversation"), {
                        session.emit("present-message", parts.joinToString("/"))
                    })
                }
            }
            val broadcast = message.obj("metadata").obj("replyBroadcast").text("rootMessageId")
            if (route.root.isEmpty() && broadcast.isNotEmpty()) NessieReplySummary(t("from a thread"), {
                session.open("${route.threadPath}/replies/${segment(broadcast)}")
            })
            if (message.optInt("attachmentCount", -1) != 0) ConversationMessageFiles(session, message)
            if (route.root.isEmpty() && !message.optBoolean("requiresConfirmation") && message.optInt("replyCount") > 0) {
                TranscriptReplies(session, message, reply, agents, people)
            }
            if (reactions.isNotEmpty()) NessieChipStrip {
                for (reaction in reactions) NessieReactionChip(reaction, { if (canPost) onReact(reaction.emoji) },
                    accessibilityLabel = "${t("Reaction")} ${reaction.emoji} ${reaction.count}", isDisabled = !canPost)
            }
        }
    }
    if (showAuthor) ConversationAuthor(session, route, author, agent, name, { showAuthor = false })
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

@Composable
internal fun ConversationRun(
    session: PageSession,
    channel: JSONObject,
    data: JSONObject,
    agents: List<JSONObject>,
    actions: PageActions,
    onThoughts: () -> Unit,
) {
    val copy = session.copy
    val agent = agents.firstOrNull { it.id == data.text("agentId") }
    val name = agent?.conversationLabel()?.ifEmpty { null } ?: copy("Assistant")
    val id = data.text("runId")
    val base = "/api/v1/agents/runs/${segment(id)}"
    var steering by remember(id) { mutableStateOf(false) }
    var input by remember(id) { mutableStateOf("") }
    val canSteer = data.text("steeringRequesterUserId") == session.route.user
    NessieMessageRow(name, "", { TranscriptAvatar(session, name, agent, true, "") },
        side = transcriptSide(channel, isMine = false),
        menu = if (!canSteer) emptyList() else listOf(listOf(
            NessieMenuItem(copy("conversation.steer"), onClick = { steering = true }),
            NessieMenuItem(copy("Pause"), onClick = {
                actions.submit(id, copy("Try again")) { session.post("$base/pause", JSONObject()) }
            }),
            NessieMenuItem(copy("Stop"), onClick = {
                actions.submit(id, copy("Try again")) { session.post("$base/cancel", JSONObject()) }
            }),
        ))) {
        TranscriptText(session, copy("Thinking…"))
        NessieLink(copy("Thought process"), onClick = onThoughts)
    }
    NessieSheet(copy("conversation.steer"), steering, { steering = false },
        confirm = NessieSheetAction(copy("Send"), enabled = input.isNotBlank(), isLoading = actions.busy != null) {
            actions.submit(id, copy("Try again")) {
                session.post("$base/steer", JSONObject().put("content", input.trim()).put("id", java.util.UUID.randomUUID().toString()))
                steering = false
            }
        }) { NessieTextField(input, { input = it }, copy("Message")) }
}


internal fun conversationTicketCanDelete(channel: JSONObject, message: JSONObject): Boolean =
    channel.text("type") == "dm" && !channel.optBoolean("isGroupDm") &&
        channel.optBoolean("viewerCanPost", true) && message.text("role") == "assistant" &&
        message.text("rootMessageId").isEmpty() && message.text("deletedAt").isEmpty() &&
        message.obj("metadata").obj("ticketWorkStarted").text("workId").isNotEmpty()
