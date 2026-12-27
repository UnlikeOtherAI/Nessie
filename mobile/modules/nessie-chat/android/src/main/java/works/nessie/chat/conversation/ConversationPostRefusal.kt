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
    !conversationReplyRoot(root, parent) -> "You cannot send messages in this conversation."
    parent.text("deletedAt").isNotEmpty() -> "This message was deleted, so it cannot take replies."
    parent.optBoolean("requiresConfirmation") ->
        "This announcement is waiting for confirmation, so it cannot take replies yet."
    else -> null
}

internal fun conversationReplyRoot(root: String, parent: JSONObject?): Boolean =
    parent != null && parent.id == root && parent.text("rootMessageId").isEmpty()

@Composable
internal fun ConversationTicketNotice(session: PageSession, ticketWork: JSONObject) {
    val writable = ticketWork.optBoolean("viewerCanPost")
    val outcome = ticketWork.text("messageOutcome").takeIf { writable }
    val message = when (outcome) {
        null -> "conversation.ticketReadOnly"
        "work_ended" -> "This ticket’s work has ended, so a message here wakes nobody. Move the ticket into a start-work column to start it again."
        "not_followed" -> "This ticket’s trigger does not read messages in its work thread, so a message here wakes nobody. Comment on the ticket instead."
        "trigger_disabled" -> "This ticket’s trigger is off, so a message here wakes nobody."
        "config_invalid" -> "This ticket’s trigger no longer matches its board, so a message here wakes nobody."
        else -> return
    }
    NessieListRow(session.copy(message), subtitle = ticketWork.text("taskTitle"), titleLines = Int.MAX_VALUE,
        onClick = if (!writable) null else ({
            val board = "/projects/${segment(ticketWork.text("projectId"))}/board"
            session.open(conversationQuery(board, "task" to ticketWork.text("taskId")))
        }))
}

@Composable
internal fun ConversationPostRefusalNotice(session: PageSession, sentence: String) {
    NessieNotice(session.copy(sentence), tone = NessieTone.Info)
}
