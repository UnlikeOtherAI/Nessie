package works.nessie.chat

import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.runtime.*
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject

/**
 * A list the server pages by cursor. A cursor means nothing in another result, so new filters start over.
 * [most] is the most rows the server gives at once. [keepsTrail] is for a server that only gives the next
 * cursor: the way back is the cursors already used.
 */
@Composable
internal fun AdvancedServerPages(
    session: AdminSession, path: String, query: List<Pair<String, String?>> = emptyList(), version: Any = 0,
    failure: String, most: Int = 100, keepsTrail: Boolean = false,
    content: @Composable ColumnScope.(List<JSONObject>) -> Unit,
) {
    val filters = advancedPath(path, *query.toTypedArray())
    var cursor by remember(filters) { mutableStateOf("") }
    var trail by remember(filters) { mutableStateOf(emptyList<String>()) }
    var backward by remember(filters) { mutableStateOf(false) }
    var page by remember(filters) { mutableIntStateOf(1) }
    var pageSize by remember { mutableIntStateOf(25) }
    val direction = if (keepsTrail) null else if (backward) "backward" else "forward"
    val address = advancedPath(
        path, *query.toTypedArray(), "direction" to direction, "limit" to pageSize.toString(), "cursor" to cursor,
    )
    val first = {
        cursor = ""
        trail = emptyList()
        backward = false
        page = 1
    }
    AdvancedRead(session, address, failure, version = version, load = { session.envelope(address) }) { answer ->
        content(answer.rows("data"))
        val meta = answer.obj("meta")
        val total = meta.advancedNumber("total")?.toInt()
        val counted = total?.let { (it + pageSize - 1) / pageSize } ?: 0
        AdminPager(
            session, page, if (meta.optBoolean("hasMore")) maxOf(page + 1, counted) else page, total, pageSize,
            onPage = { next ->
                val forward = next > page
                val target = meta.text(if (forward) "nextCursor" else "prevCursor")
                if (keepsTrail && !forward) {
                    cursor = trail.lastOrNull().orEmpty()
                    trail = trail.dropLast(1)
                    page = next
                } else if (target.isNotEmpty()) {
                    if (keepsTrail) trail = trail + cursor
                    cursor = target
                    backward = !forward
                    page = next
                } else if (!forward) first()
            },
            onPageSize = {
                pageSize = minOf(it, most)
                first()
            },
        )
    }
}

/** Who a record names: a person, an agent or a part of Nessie. An id nobody knows is shown short, never left out. */
internal class AdvancedActors(
    val people: Map<String, String> = emptyMap(), private val agents: Map<String, String> = emptyMap(),
) {
    fun name(kind: String, id: String): String {
        if (kind == "user") return people[id]?.ifEmpty { null } ?: id.take(8)
        val known = agents[id]?.ifEmpty { null } ?: people[id]?.ifEmpty { null }
        return known ?: if (isUuid(id)) id.take(8) else id
    }

    private fun isUuid(id: String): Boolean = try {
        UUID.fromString(id)
        id.length == 36
    } catch (_: IllegalArgumentException) {
        false
    }

    companion object {
        suspend fun read(session: AdminSession): AdvancedActors = coroutineScope {
            val users = async { advancedQuietly { session.envelope("/api/v1/identity/users") } }
            val agents = async { advancedQuietly { session.envelope("/api/v1/agents?scope=all") } }
            val assistant = async { advancedQuietly { session.get("/api/v1/messaging/personal-assistant") } }
            val retired = async { advancedQuietly { session.envelope("/api/v1/agents/retired-identities") } }
            val named = agents.await().rows("data").associate { it.id to it.text("name") }.toMutableMap()
            assistant.await().optJSONObject("agent")?.let { named[it.id] = it.text("name") }
            retired.await().advancedStrings("data").forEach { named[it] = session.adminText("common.retiredAgent") }
            AdvancedActors(
                users.await().rows("data").associate {
                    it.id to it.text("displayName").ifEmpty { it.text("email") }
                },
                named,
            )
        }

        fun kind(session: AdminSession, kind: String): String = when (kind) {
            "user" -> session.adminText("common.actorKind.person")
            "agent" -> session.adminText("common.actorKind.agent")
            "service" -> session.adminText("common.actorKind.service")
            "system" -> session.adminText("common.actorKind.system")
            else -> kind
        }
    }
}

/** What a screen can do without: an empty answer instead of a refusal. */
internal suspend fun advancedQuietly(read: suspend () -> JSONObject): JSONObject = try {
    read()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    JSONObject()
}
