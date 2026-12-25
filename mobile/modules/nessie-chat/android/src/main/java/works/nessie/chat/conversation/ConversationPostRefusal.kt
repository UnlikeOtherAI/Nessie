package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Why a person has no message box here, by the same rules as the web room controls and `ChatPostRefusal` on
 * iOS: the composer is membership, not management. Null where they may write.
 */
internal fun conversationPostRefusal(channel: JSONObject, root: String, parent: JSONObject?): String? = when {
    channel.text("type") != "dm" && !channel.optBoolean("viewerIsMember", true) ->
        if (channel.text("visibility") == "public") "Join this channel to send messages."
        else "You are not a member of this channel, so you cannot send messages in it."
    !channel.optBoolean("viewerCanPost", true) ->
        if (channel.optBoolean("adminOnlyPosting")) "This channel is read-only. Only administrators can post."
        else "You cannot send messages in this conversation."
    root.isEmpty() || parent == null -> null
    parent.text("deletedAt").isNotEmpty() -> "This message was deleted, so it cannot take replies."
    parent.optBoolean("requiresConfirmation") ->
        "This announcement is waiting for confirmation, so it cannot take replies yet."
    else -> null
}

@Composable
internal fun ConversationPostRefusalNotice(session: PageSession, sentence: String) {
    NessieNotice(session.copy(sentence), tone = NessieTone.Info)
}
