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
    message: JSONObject,
    highlight: Boolean,
    onRefresh: () -> Unit,
    onReact: (String) -> Unit,
    onChooseReaction: () -> Unit,
    onCopy: () -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit,
    onUnread: () -> Unit,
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
    val name = author.conversationLabel().ifEmpty { agent?.conversationLabel().orEmpty() }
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
        add(NessieMenuItem(t("Copy text"), NessieIconName.Copy, onClick = onCopy))
        add(NessieMenuItem(t("Mark unread"), onClick = onUnread))
        if (canPost) add(NessieMenuItem(t("Create ticket"), onClick = { ticket = true }))
        if (mine && canPost) {
            add(NessieMenuItem(t("Edit message"), NessieIconName.Pencil, onClick = onEdit))
        }
        if (canPost && (mine || ticketCard)) {
            add(NessieMenuItem(t("Delete message"), NessieIconName.Trash, destructive = true, onClick = onDelete))
        }
    })
    val reactions = if (canPost && readable) message.rows("reactions").filter { it.text("emoji").isNotEmpty() }
        .groupBy { it.text("emoji") }.map { (emoji, entries) ->
            NessieReaction(emoji, entries.size, entries.any { it.text("userId") == session.route.user })
        } else emptyList()
    NessieMessageRow(
        name, t.date(message.text("createdAt")),
        { NessiePressable({ showAuthor = true }) {
            NessieAvatar(name, icon = if (role == "assistant") NessieIconName.Bot else null,
                shape = if (role == "assistant") NessieAvatarShape.Tile else NessieAvatarShape.Circle)
        } },
        text = when {
            message.optBoolean("restricted") -> t("Restricted message")
            !readable -> t("Message deleted")
            conversationCardsReplaceText(message) -> null
            else -> message.text("content").ifEmpty { null }
        },
        tag = if (role == "assistant" && channel.text("type") != "dm") t("agent") else null,
        note = if (readable && message.text("editedAt").isNotEmpty()) t("(edited)") else null,
        isHighlighted = highlight, menu = menu, reactions = reactions, onReact = { onReact(it.emoji) },
    ) {
        if (readable) {
            ConversationCards(session, message, route.channel, route.thread, onRefresh)
            val broadcast = message.obj("metadata").obj("replyBroadcast").text("rootMessageId")
            if (route.root.isEmpty() && broadcast.isNotEmpty()) NessieReplySummary(t("from a thread"), {
                session.open("${route.threadPath}/replies/${segment(broadcast)}")
            })
            if (message.optInt("attachmentCount", -1) != 0) ConversationMessageFiles(session, message)
            if (route.root.isEmpty() && !message.optBoolean("requiresConfirmation") && message.optInt("replyCount") > 0) {
                val count = message.optInt("replyCount")
                NessieReplySummary(t(if (count == 1) "conversation.oneReply" else "%lld replies", count), reply,
                    unread = message.optInt("unreadReplyCount"))
            }
        }
    }
    if (showAuthor) ConversationAuthor(session, route, author, agent, name, { showAuthor = false })
    if (ticket) ConversationTicket(session, route, message, { ticket = false })
}

@Composable
private fun ConversationMessageFiles(session: PageSession, message: JSONObject) {
    val actions = rememberActions()
    val read = readPage(message.id, actions.version) {
        session.page("/api/v1/knowledge/messages/${segment(message.id)}/attachments").rows("data")
    }
    ConversationReadStatus(session, read, actions)
    read.value.orEmpty().forEach { ConversationFile(session, it) }
}

@Composable
internal fun ConversationRun(
    session: PageSession,
    data: JSONObject,
    agents: List<JSONObject>,
    actions: PageActions,
) {
    val copy = session.copy
    val agent = agents.firstOrNull { it.id == data.text("agentId") }
    val name = agent?.conversationLabel()?.ifEmpty { null } ?: copy("Assistant")
    val id = data.text("runId")
    val base = "/api/v1/agents/runs/${segment(id)}"
    var steering by remember(id) { mutableStateOf(false) }
    var input by remember(id) { mutableStateOf("") }
    val canSteer = data.text("steeringRequesterUserId") == session.route.user
    NessieMessageRow(name, "", { NessieAvatar(name, icon = NessieIconName.Bot, shape = NessieAvatarShape.Tile) },
        text = data.text("content").ifEmpty { data.text("thinking").ifEmpty { copy("Thinking…") } },
        menu = if (!canSteer) emptyList() else listOf(listOf(
            NessieMenuItem(copy("conversation.steer"), onClick = { steering = true }),
            NessieMenuItem(copy("Pause"), onClick = {
                actions.submit(id, copy("Try again")) { session.post("$base/pause", JSONObject()) }
            }),
            NessieMenuItem(copy("Stop"), onClick = {
                actions.submit(id, copy("Try again")) { session.post("$base/cancel", JSONObject()) }
            }),
        )))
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
