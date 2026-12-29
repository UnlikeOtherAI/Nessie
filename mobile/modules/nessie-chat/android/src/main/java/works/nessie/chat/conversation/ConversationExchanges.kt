package works.nessie.chat

import android.icu.text.ListFormatter
import android.os.Build
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/**
 * An agent's exchanges with other agents, which are conversations too. They are read on their own cursor and drawn
 * among the chats by when each last spoke, so a failure here never hides the chats.
 */
internal class ConversationExchangeRows(
    private val session: PageSession, private val agent: String,
) {
    var rows by mutableStateOf(emptyList<JSONObject>())
    var depth by mutableIntStateOf(1)
    var hasMore by mutableStateOf(false)
    var loading by mutableStateOf(true)
    var failed by mutableStateOf(false)
    var retry by mutableIntStateOf(0)

    fun more() {
        if (loading || failed || !hasMore) return
        loading = true
        depth++
    }

    fun again() {
        if (loading || !failed) return
        failed = false
        loading = true
        retry++
    }

    @Composable
    fun Row(exchange: JSONObject) {
        val copy = session.copy
        val others = exchange.rows("participants").filter { it.id != agent }.map { it.text("name") }
        val title = exchange.text("title")
        NessieConversationRow(
            if (others.isEmpty()) title else exchangeNames(session, others) + " · " + title,
            preview = exchange.text("lastMessagePreview").ifBlank { null },
            time = copy.date(exchange.text("lastActivityAt")).ifEmpty { null },
        ) {
            session.open("/admin/agents/${segment(agent)}/communications/${segment(exchange.id)}")
        }
    }
}

@Composable
internal fun rememberConversationExchanges(
    session: PageSession, agent: String, search: String,
): ConversationExchangeRows {
    val list = remember(session, agent, search) { ConversationExchangeRows(session, agent) }
    LaunchedEffect(list, list.depth, list.retry, LocalGrantRevision.current) {
        while (true) {
            if (list.failed) list.loading = true
            list.failed = false
            try {
                val read = mutableListOf<JSONObject>()
                var cursor = ""
                var more = false
                for (index in 0 until list.depth) {
                    val path = conversationQuery("/api/v1/agents/${segment(agent)}/communications",
                        "limit" to "30", "q" to search, "cursor" to cursor)
                    val page = session.page(path)
                    read += page.obj("data").rows("items")
                    cursor = page.obj("meta").text("nextCursor")
                    more = page.obj("meta").optBoolean("hasMore") && cursor.isNotEmpty()
                    if (!more) break
                }
                list.rows = read.filter { it.id.isNotEmpty() }.distinctBy { it.id }
                list.hasMore = more
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                // Somebody who may not read the agent's exchanges has none here.
                if (error is PageFailure && error.code in setOf("HTTP_403", "HTTP_404")) {
                    list.rows = emptyList()
                    list.hasMore = false
                } else list.failed = true
            }
            list.loading = false
            delay(15_000)
        }
    }
    return list
}

private fun exchangeNames(session: PageSession, names: List<String>): String =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ListFormatter.getInstance(session.copy.locale).format(names)
    else names.joinToString(", ")
