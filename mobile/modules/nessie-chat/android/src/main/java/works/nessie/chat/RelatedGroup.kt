package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject

/** What one group of related cards holds now. [more] is null when the server admits no further row. */
internal class RelatedFound(val cards: List<JSONObject>, val unavailable: Boolean, val more: (() -> Unit)?)

/**
 * One group of the web's `RelatedPanel`: what is connected to one thing. The server chooses the cards, their
 * order and their destinations. A group it does not offer, an empty one and a failed read draw nothing.
 */
@Composable
internal fun RelatedGroup(
    session: PageSession, actions: PageActions, kind: String, seed: String, link: String,
    content: @Composable (RelatedFound) -> Unit,
) {
    var cursor by remember(seed) { mutableStateOf("") }
    var cards by remember(seed) { mutableStateOf(listOf<JSONObject>()) }
    val path = clientsQuery(
        "/api/v1/messaging/related", "kind" to kind, "id" to seed, "links" to link, "cursor" to cursor,
    )
    val read = readPage(session.route.owner to path, actions.version) {
        session.get(path).rows("groups").firstOrNull() ?: JSONObject()
    }
    val group = read.value ?: JSONObject()
    val unavailable = cursor.isEmpty() && group.text("state") == "unavailable"
    val found = if (group.text("state") == "found") group.rows("cards") else emptyList()
    val shown = (cards + found).distinctBy { it.obj("ref").text("id") }
    if (shown.isEmpty() && !unavailable) return
    val next = group.text("next")
    content(RelatedFound(shown, unavailable, if (next.isEmpty()) null else ({
        cards = shown
        cursor = next
    })))
}
