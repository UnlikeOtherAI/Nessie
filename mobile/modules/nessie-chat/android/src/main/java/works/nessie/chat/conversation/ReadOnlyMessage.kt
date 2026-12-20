package works.nessie.chat

import androidx.compose.runtime.Composable
import org.json.JSONObject
import works.nessie.ui.*

/** Activity feeds share transcript presentation, without the channel's write actions. */
@Composable
internal fun ReadOnlyMessage(session: PageSession, message: JSONObject, replies: (() -> Unit)? = null) {
    val copy = session.copy
    val restricted = message.optBoolean("restricted")
    val deleted = message.text("deletedAt").isNotEmpty()
    val agent = message.text("role") == "assistant"
    val name = if (restricted) copy("Restricted message") else message.obj("author").conversationLabel()
        .ifEmpty { message.obj("agent").conversationLabel() }
        .ifEmpty { copy(if (agent) "Assistant" else "Member") }
    NessieMessageRow(name, copy.date(message.text("createdAt")),
        { NessieAvatar(name, icon = if (agent) NessieIconName.Bot else null,
            shape = if (agent) NessieAvatarShape.Tile else NessieAvatarShape.Circle) },
        text = when {
            restricted -> null
            deleted -> copy("Message deleted")
            else -> null
        },
        note = if (!restricted && !deleted && message.text("editedAt").isNotEmpty()) copy("(edited)") else null,
    ) {
        if (!restricted && !deleted) {
            TranscriptText(session, message.text("content").ifEmpty { message.text("body").ifEmpty { message.text("text") } })
            if (message.optInt("attachmentCount") > 0) ConversationMessageFiles(session, message)
            val count = message.optInt("replyCount")
            if (replies != null && count > 0) {
                TranscriptReplies(session, message, replies)
            }
        }
    }
}
