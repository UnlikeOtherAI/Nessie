package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import org.json.JSONObject
import works.nessie.ui.*

internal data class WaitingCard(val id: String, val message: String, val root: String, val title: String)

internal fun waitingCard(route: ConversationRoute, found: JSONObject, card: JSONObject): WaitingCard? {
    val id = found.text("cardId")
    val message = found.text("messageId")
    val root = found.text("rootMessageId")
    if (!found.hasCardId("cardId") || !found.hasCardId("messageId") ||
        (root.isNotEmpty() && !found.hasCardId("rootMessageId")) ||
        (route.root.isNotEmpty() && root.ifEmpty { message } != route.root) ||
        card.text("threadId") != route.thread || card.text("messageId") != message ||
        card.text("cardId") != id || card.text("action") != "respond" || card.text("status") != "open") return null
    return WaitingCard(id, message, root, card.text("title"))
}

private suspend fun PageSession.waitingForResponse(route: ConversationRoute): WaitingCard? {
    val path = "/api/v1/agents/threads/${segment(route.thread)}/waiting-card?channelId=${segment(route.channel)}" +
        if (route.root.isEmpty()) "" else "&rootMessageId=${segment(route.root)}"
    val found = get(path).obj("card")
    if (!found.hasCardId("cardId")) return null
    val card = get("/api/v1/agents/agent-cards/" + segment(found.text("cardId")))
    return waitingCard(route, found, card)
}

@Composable
internal fun ConversationWaiting(session: PageSession, route: ConversationRoute, state: ConversationTranscriptState) {
    val t = session.copy
    val active = LocalPagePresented.current && state.ready && !state.withdrawn
    var waiting by remember(session.route.owner, route, LocalGrantRevision.current) {
        mutableStateOf<WaitingCard?>(null)
    }
    LaunchedEffect(active, session, route, state.refresh, LocalGrantRevision.current) {
        if (!active) return@LaunchedEffect
        do {
            val latest = try {
                session.waitingForResponse(route)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                if (error.accessLost) waiting = null
                if (waiting == null) break
                delay(30_000)
                continue
            }
            if (!isActive || !session.active()) break
            waiting = latest
            if (latest == null) break
            delay(30_000)
        } while (isActive)
    }
    if (!active) return
    val item = waiting ?: return
    var expanded by remember(item.id) { mutableStateOf(false) }
    NessieListRow(t("Waiting on you"), subtitle = item.title,
        accessory = NessieRowAccessory.Value(t("Answer here")), onClick = { expanded = true })
    NessieLink(t("Go to message"), onClick = { session.open(route.messagePath(item.message, item.root)) })
    if (expanded) NessieSheet(item.title.ifBlank { t("Waiting on you") }, true, { expanded = false },
        size = NessieSheetSize.Large) {
        val message = remember(item) {
            cardJson("id" to item.message, "channelId" to route.channel, "threadId" to route.thread,
                "rootMessageId" to item.root.ifBlank { null },
                "metadata" to cardJson("agentCard" to cardJson("cardId" to item.id)))
        }
        CardAgent(ConversationCard(session, message, route.channel, route.thread) {
            expanded = false
            waiting = null
            state.refresh++
        })
    }
}
