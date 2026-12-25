package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** One open family chat: the room, who is in it and which of its threads is being read. */
internal data class FamilyOpenChat(
    val chat: FamilyChat,
    /** The room as the conversation reads it. */
    val channel: JSONObject,
    val users: List<JSONObject>,
    val agents: List<JSONObject>,
    val viewer: FamilyViewer,
    val thread: String,
    val root: String,
)

private val starterKeys = setOf("digit", "lingo", "atom", "sage", "coach", "basil", "tick", "clip", "atlas")

/**
 * Whose three things to ask an empty chat offers: the person's own Nessie, or the one helper of a
 * one-to-one chat the family has words for. Decided from what the chat is, never from a name.
 */
internal val FamilyOpenChat.starterKey: String?
    get() {
        if (chat.kind != FamilyChatKind.Helper || chat.people.isNotEmpty()) return null
        if (chat.personalAssistant) return "nessie"
        return chat.helpers.singleOrNull()?.text("recruitKey")?.takeIf { it in starterKeys }
    }

/** Only a group chat is managed here: the family chat is never left, a one-to-one has nobody to add. */
internal val FamilyOpenChat.managed: Boolean
    get() = chat.kind == FamilyChatKind.Group && channel.text("type") == "standard" &&
        channel.optBoolean("viewerCanManage")

/** The line under the chat's name: who is in it, or what the helper does. */
internal fun PageSession.familyChatSubtitle(open: FamilyOpenChat): String = when {
    open.chat.kind == FamilyChatKind.Family -> fam("chat.everyone")
    open.chat.kind == FamilyChatKind.Group -> {
        val me = open.users.firstOrNull { it.id == open.viewer.userId }?.text("displayName").orEmpty()
        val separator = fam("chat.listSeparator")
        val people = (listOf(me) + open.chat.people.map { it.text("displayName") }).filter { it.isNotEmpty() }
        listOf(people.joinToString(separator), open.chat.helpers.joinToString(separator) { it.text("name") })
            .filter { it.isNotEmpty() }.joinToString(" · ")
    }
    open.chat.personalAssistant -> fam("chat.nessieRole")
    else -> open.starterKey?.let { famHome("helpers.helper.$it.job") }
        ?: open.chat.helpers.firstOrNull()?.text("role").orEmpty()
}

internal fun PageSession.familyChatPlaceholder(open: FamilyOpenChat): String =
    if (open.chat.kind == FamilyChatKind.Family) fam("chat.composer.family")
    else fam("chat.composer.chat", "name" to familyChatName(open.chat))

/** The person's own assistant's chat, made on the first ask and never before one. */
internal suspend fun PageSession.familyAssistantChat(): JSONObject {
    val current = get("/api/v1/messaging/personal-assistant").obj("channel")
    if (current.id.isNotEmpty()) return current
    return post("/api/v1/messaging/personal-assistant/bootstrap", JSONObject()).obj("channel")
}

/** Sends a line, with any files, as the person's own message and answers the chat it went to. */
internal suspend fun PageSession.familyAskAssistant(content: String, attachments: List<String> = emptyList()): String {
    val channel = familyAssistantChat()
    val body = JSONObject().put("content", content).put("clientMessageId", UUID.randomUUID().toString())
    if (attachments.isNotEmpty()) body.put("attachmentIds", JSONArray(attachments))
    post("/api/v1/messaging/threads/${segment(channel.text("defaultThreadId"))}/messages", body)
    return channel.id
}

/** The writes New chat and Add people share. */
internal suspend fun PageSession.familyAddToChat(channel: String, people: List<String>, helpers: List<String>) {
    for (user in people) {
        post("/api/v1/messaging/channels/${segment(channel)}/members", JSONObject().put("userId", user))
    }
    for (agent in helpers) {
        post("/api/v1/agents/${segment(agent)}/bindings", JSONObject().put("channelId", channel))
    }
}
