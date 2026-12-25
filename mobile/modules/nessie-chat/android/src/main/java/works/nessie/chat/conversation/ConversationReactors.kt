package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Who reacted to a message, one row for each emoji. */
@Composable
internal fun ConversationReactors(
    session: PageSession, message: JSONObject, agents: List<JSONObject>, people: Map<String, JSONObject>,
    close: () -> Unit,
) {
    val t = session.copy
    fun name(reaction: JSONObject): String {
        val user = reaction.text("userId")
        if (user.isNotEmpty() && user == session.route.user) return t("You")
        val agent = agents.firstOrNull { it.id == reaction.text("agentId") }
        val person = people[user]
        return (agent ?: person)?.conversationLabel()?.takeIf(String::isNotBlank) ?: t("Someone")
    }
    NessieSheet(t("Who reacted"), true, close) {
        message.rows("reactions").filter { it.text("emoji").isNotEmpty() }.groupBy { it.text("emoji") }
            .forEach { (emoji, entries) ->
                NessieListRow(emoji, subtitle = entries.joinToString(", ", transform = ::name),
                    subtitleLines = Int.MAX_VALUE)
            }
    }
}
