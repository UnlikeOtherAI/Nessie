package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal fun conversationContainsMention(text: String, name: String): Boolean {
    if (name.isBlank()) return false
    val token = "@$name"
    var end = 0
    while (true) {
        val index = text.indexOf(token, end, ignoreCase = true)
        if (index < 0) return false
        end = index + token.length
        val before = text.getOrNull(index - 1)
        val after = text.getOrNull(end)
        val left = before == null || before.isWhitespace() || before in "([{"
        val right = after == null || after.isWhitespace() || after in ",.!?;:)]}"
        if (left && right) return true
    }
}

internal fun conversationSendArrived(
    attempt: String, delivered: String, role: String, author: String, user: String, hidden: Boolean,
): Boolean = attempt.isNotEmpty() && delivered == attempt && role == "user" &&
    author.isNotEmpty() && author == user && !hidden

internal fun conversationRefusalSettles(code: String, requested: Boolean, accepted: Boolean) =
    !requested && !accepted && code in setOf("HTTP_400", "HTTP_404", "HTTP_409", "HTTP_413", "HTTP_422")

internal class ConversationAudience(val request: JSONObject, val outside: List<String>, val canInvite: Boolean)

/** Adding the mentioned people stopped part-way; [remaining] are the ones still to add. */
internal class MentionAddFailure(val remaining: ConversationAudience) : Exception()

internal suspend fun conversationCheckAudience(
    session: PageSession, route: ConversationRoute, request: JSONObject,
): ConversationAudience? {
    val users = request.optJSONArray("channelMentionUserIds") ?: return null
    if (users.length() == 0) return null
    val ids = (0 until users.length()).map { users.optString(it) }
    val result = session.get(conversationQuery("${route.channelApi}/mention-audience", "userIds" to ids.joinToString(",")))
    if (result.optBoolean("unavailable")) throw PageFailure("MENTION_UNAVAILABLE")
    val outside = result.optJSONArray("outsiderUserIds")
    val outsiders = if (outside == null) emptyList() else (0 until outside.length()).map { outside.optString(it) }
    return if (outsiders.isEmpty()) null else ConversationAudience(request, outsiders, result.optBoolean("viewerCanAddMembers"))
}

internal suspend fun conversationChooseAudience(
    session: PageSession, route: ConversationRoute, audience: ConversationAudience, choice: String,
): JSONObject {
    val request = JSONObject(audience.request.toString())
    if (choice == "invite") {
        require(audience.canInvite)
        audience.outside.forEachIndexed { index, id ->
            try {
                session.post("${route.channelApi}/members", JSONObject().put("userId", id))
            } catch (failure: PageFailure) {
                throw MentionAddFailure(ConversationAudience(
                    audience.request, audience.outside.drop(index), audience.canInvite))
            }
        }
    } else {
        val users = request.optJSONArray("channelMentionUserIds") ?: JSONArray()
        request.put("channelMentionUserIds", JSONArray(
            (0 until users.length()).map { users.optString(it) }.filterNot { it in audience.outside }
        ))
    }
    if (choice == "direct") {
        request.put("copies", JSONArray(audience.outside.map { user ->
            JSONObject().put("userId", user).put("clientMessageId", UUID.randomUUID().toString())
        }))
    }
    return request
}

internal suspend fun conversationDeliver(
    session: PageSession,
    route: ConversationRoute,
    agent: JSONObject?,
    agentHome: Boolean,
    draft: ConversationDraft,
    state: ConversationTranscriptState,
    saved: JSONObject,
) {
    val request = JSONObject(saved.toString())
    val previouslyRequested = request.optBoolean("requested")
    var sourceAccepted = request.optBoolean("sourcePosted")
    draft.sending = true
    try {
        val thread = request.text("targetThreadId").ifEmpty {
            if (!agentHome) route.thread else {
                conversationCreateThread(session, route.channel, requireNotNull(agent).id).also {
                    request.put("targetThreadId", it)
                    draft.attempt = JSONObject(request.toString())
                    draft.checkpoint()
                }
            }
        }
        request.put("requested", true)
        draft.attempt = JSONObject(request.toString())
        draft.checkpoint()
        val payload = JSONObject(request.toString()).apply {
            listOf("targetThreadId", "targetChannelId", "requested", "sourcePosted", "copies").forEach { remove(it) }
        }
        val before = livenessSignature(state.rows, session.route.user)
        val result = session.post("/api/v1/messaging/threads/${segment(thread)}/messages", payload)
        sourceAccepted = true
        if (state.responding || state.rows.any { it.text("role") == "assistant" }) state.awaiting = before
        val message = result.optJSONObject("message")
        if (message != null) {
            state.rows = conversationMerge(state.rows, listOf(message))
            // An agent asked to open a page finds the screen this was written on.
            session.emit("message-sent", "$thread/${message.id}")
        }
        if (request.text("targetChannelId").isEmpty()) {
            val asked = result.rows("pendingAgentInvites").filterNot { added -> draft.invites.any { it.id == added.id } }
            draft.invites = draft.invites + asked.map { it.put("triggerMessageId", message?.id.orEmpty()) }
        }
        state.refresh++
        val copies = request.rows("copies")
        if (copies.isNotEmpty()) {
            request.put("sourcePosted", true)
            draft.attempt = JSONObject(request.toString())
            draft.checkpoint()
            if (message == null || message.text("content") != request.text("content") || message.text("deletedAt").isNotEmpty()) {
                throw PageFailure("SOURCE_CHANGED")
            }
        }
        for ((index, copy) in copies.withIndex()) {
            val room = session.post("/api/v1/messaging/dm/${segment(copy.text("userId"))}", JSONObject())
            val target = room.text("defaultThreadId")
            if (segment(target).isEmpty()) throw PageFailure("CONVERSATION_UNAVAILABLE")
            session.post("/api/v1/messaging/threads/${segment(target)}/messages",
                JSONObject().put("content", request.text("content"))
                    .put("clientMessageId", copy.text("clientMessageId"))
                    .put("directTextRecipientId", copy.text("userId")))
            request.put("copies", JSONArray(copies.drop(index + 1)))
            draft.attempt = JSONObject(request.toString())
            draft.checkpoint()
        }
        draft.settled()
        val destination = request.text("targetChannelId")
        if (destination.isNotEmpty()) session.open(route.copy(channel = destination, thread = thread).threadPath)
        else if (agentHome) session.open(route.copy(thread = thread).threadPath)
    } catch (error: PageFailure) {
        if (conversationRefusalSettles(error.code, previouslyRequested, sourceAccepted)) {
            draft.attempt = null
            draft.checkpoint()
        }
        throw error
    } finally { draft.sending = false }
}
