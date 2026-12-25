package works.nessie.chat

import androidx.compose.runtime.compositionLocalOf
import org.json.JSONObject

/** An earlier message as the conversation a link sits in has it. No excerpt where the reader may not read it. */
internal data class EarlierMessage(val author: String, val excerpt: String)

internal val LocalEarlierMessage = compositionLocalOf<(String) -> EarlierMessage?> { { null } }

private const val excerptLength = 140

/** Answers from the loaded messages, never a copy kept on the reply. */
internal fun earlierMessages(
    session: PageSession, rows: List<JSONObject>, agents: List<JSONObject>,
): (String) -> EarlierMessage? = { id ->
    rows.firstOrNull { it.id == id && it.text("deletedAt").isEmpty() }?.let { message ->
        val copy = session.copy
        val flat = if (message.optBoolean("restricted")) ""
            else copy.messageText(message).replace(Regex("\\s+"), " ").trim()
        val agent = message.text("agentId")
        val author = when {
            message.text("role") == "assistant" && agent.isNotEmpty() ->
                agents.firstOrNull { it.id == agent }?.conversationLabel()?.ifEmpty { null } ?: copy("Assistant")
            message.text("userId") == session.route.user -> copy("You")
            else -> message.obj("author").conversationLabel().ifEmpty { copy("Someone") }
        }
        EarlierMessage(author, if (flat.length <= excerptLength) flat else flat.take(excerptLength) + "…")
    }
}
