package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * What an external agent's empty conversation says: who it is and a few things
 * to ask, each sent as it stands. All of it comes from the product's manifest.
 */
@Composable
internal fun ConversationExternalIntro(session: PageSession, channel: JSONObject, ask: (String) -> Unit) {
    val copy = session.copy
    val label = channel.text("label")
    val path = "/api/v1/integrations/products"
    // A failed read leaves the agent's name alone, as the web does.
    val identity = readPage(path to label, 0) {
        val product = session.page(path).rows("data").firstOrNull { it.text("name") == label }
            ?: return@readPage JSONObject()
        val manifest = session.get("$path/${segment(product.text("slug"))}/manifest")
        val chat = manifest.rows("surfaces").firstOrNull { it.text("type") == "chat_assistant" } ?: JSONObject()
        JSONObject()
            .put("name", chat.text("label").ifEmpty { product.text("name") })
            .put("about", chat.text("description").ifEmpty { product.text("summary") })
            .put("starters", manifest.optJSONArray("conversationStarters"))
    }.value
    val starters = identity?.optJSONArray("starters")
    NessieEmptyState(
        identity?.text("name").orEmpty().ifEmpty { label },
        message = identity?.text("about")?.ifEmpty { null },
    )
    if (starters != null && starters.length() > 0) {
        NessieSection(title = copy("Try asking")) {
            (0 until starters.length()).map { starters.optString(it) }.filter { it.isNotEmpty() }.forEach {
                NessieListRow(it, titleLines = Int.MAX_VALUE, onClick = { ask(it) })
            }
        }
    }
}
