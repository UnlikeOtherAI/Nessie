package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

internal data class MoveKey(val scope: String, val generation: String, val thread: String)
internal data class KeptUpdates(val previous: String, val rows: List<JSONObject>)

private fun PageSession.moveKey(route: ConversationRoute) =
    MoveKey(this.route.preferenceKey(route.channel), this.route.generation, route.thread)

/** A realtime refresh can remove the source before the move's response arrives.
 * Keep the press across reentry and deliver any partial result once, outside the URL. */
internal object ConversationMoves {
    private val presses = mutableMapOf<MoveKey, String>()
    private val arrivals = mutableMapOf<MoveKey, KeptUpdates>()

    @Synchronized fun pending(key: MoveKey) = presses.containsKey(key)
    @Synchronized fun start(key: MoveKey) = presses.getOrPut(key) { UUID.randomUUID().toString() }
    @Synchronized fun finish(key: MoveKey, id: String, to: String = "", kept: List<JSONObject> = emptyList()): Boolean {
        if (presses[key] != id) return false
        presses.remove(key)
        if (kept.isNotEmpty()) arrivals[key.copy(thread = to)] = KeptUpdates(key.thread, kept)
        return true
    }
    @Synchronized fun take(key: MoveKey) = arrivals.remove(key)
    @Synchronized fun retire(generation: String? = null) {
        presses.keys.removeAll { generation == null || it.generation == generation }
        arrivals.keys.removeAll { generation == null || it.generation == generation }
    }
}

internal fun moveRefusal(status: Int?, code: String): String? {
    if (status == null || status !in 400..499 || status == 408 || status == 429) return null
    return when (code) {
        "CLIENT_REQUEST_ID_REUSED" -> "requestReused"
        "DESTINATION_NOT_FOUND" -> "destinationGone"
        "DESTINATION_REFUSED" -> "destinationRefused"
        "NOTHING_TO_MOVE" -> "nothingToMove"
        "SAME_CONVERSATION" -> "sameConversation"
        "SKIP_WHEN_EMPTY" -> "skipWhenEmpty"
        "THREAD_NOT_FOUND" -> "notFound"
        else -> "failed"
    }
}

internal class ConversationMove(
    val offered: Boolean, val busy: Boolean, val message: String?, val dismiss: () -> Unit, val send: () -> Unit,
)

@Composable
internal fun rememberConversationMove(
    session: PageSession, route: ConversationRoute, record: JSONObject?, channel: JSONObject?, agent: JSONObject?,
): ConversationMove? {
    val key = session.moveKey(route)
    val actions = rememberActions()
    var message by remember(key) { mutableStateOf(if (ConversationMoves.pending(key)) "unconfirmed" else null) }
    val eligible = channel != null && channel.text("type") == "dm" && !channel.optBoolean("isGroupDm") &&
        agent != null && record != null && record.text("agentId") == agent.id && !record.optBoolean("isGeneral") &&
        record.optJSONObject("source") != null && route.thread.isNotBlank()
    if (!eligible && message == null && actions.busy == null) return null
    return ConversationMove(eligible && message == null, actions.busy != null, message, { message = null }) {
        actions.submit("move", session.copy("conversation.move.unconfirmed")) {
            message = null
            val id = ConversationMoves.start(key)
            try {
                val result = session.post("/api/v1/agents/threads/${segment(route.thread)}/move-updates",
                    JSONObject().put("to", "new").put("clientRequestId", id))
                val thread = result.text("threadId")
                check(segment(thread).isNotEmpty() && result.text("channelId") == route.channel)
                val kept = if (result.optBoolean("repeated")) emptyList() else result.rows("keptBehind")
                if (ConversationMoves.finish(key, id, thread, kept)) session.open(route.copy(thread = thread).threadPath)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                val failure = error as? PageFailure
                val refusal = moveRefusal(failure?.code?.removePrefix("HTTP_")?.toIntOrNull(),
                    failure?.detail?.text("code").orEmpty())
                if (refusal != null) ConversationMoves.finish(key, id)
                message = refusal ?: "unconfirmed"
            }
        }
    }
}

@Composable
internal fun ConversationMoveStatus(session: PageSession, route: ConversationRoute, move: ConversationMove?) {
    val copy = session.copy
    val key = session.moveKey(route)
    var arrival by remember(key) { mutableStateOf<KeptUpdates?>(null) }
    LaunchedEffect(key) { arrival = ConversationMoves.take(key) }
    arrival?.let { kept ->
        NessieSection(title = copy("conversation.move.keptTitle")) {
            for (row in kept.rows) {
                val reason = if (row.text("reason") == "already_there") "keptAlreadyThere" else "keptSkipWhenEmpty"
                NessieListRow(row.text("name").ifBlank { conversationSourceTitle(copy, row.text("kind")) },
                    subtitle = copy("conversation.move.$reason"), subtitleLines = 4)
            }
            NessieListRow(copy("conversation.move.keptBack"), onClick = {
                session.open(route.copy(thread = kept.previous).threadPath)
            })
            NessieListRow(copy("conversation.move.dismiss"), onClick = { arrival = null })
        }
    }
    if (move?.busy == true) NessieSpinner(label = copy("conversation.move.pending"))
    move?.message?.let { keyName ->
        val retry = keyName == "unconfirmed"
        NessieErrorState(copy("conversation.move.$keyName"), layout = NessieStateLayout.Inline,
            onRetry = if (retry) move.send else null)
        if (!retry) NessieButton(copy("conversation.move.dismiss"), move.dismiss)
    }
}
