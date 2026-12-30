package works.nessie.chat

import androidx.compose.runtime.staticCompositionLocalOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/** A Markdown link, an agent and a tool read all open through the same session route. */
internal class T3Navigation(val open: (String) -> Unit, val agents: () -> Unit)
internal val LocalT3Navigation = staticCompositionLocalOf { T3Navigation({}, {}) }

internal val T3SessionModel.route: String get() = "/dev/t3/${segment(machine)}/${segment(thread)}"

/** Ticket access alone never supplies a computer or a session. Require a match in the signed-in team's list. */
internal suspend fun PageSession.t3TicketRoute(href: String, machine: String): String? = quietly {
    if (t3Link(href) != T3Link.Thread) return@quietly null
    val machines = page(DEV_T3_LISTS).optJSONArray("data") ?: return@quietly null
    val request = withContext(Dispatchers.Default) {
        val ask = cardJson("kind" to "destination", "href" to href, "executorId" to machine,
            "machines" to machines, "locale" to copy.locale.toLanguageTag(), "request" to JSONObject())
        cardJson("action" to "session", "screen" to "ticket-link", "ask" to ask).toString()
    }
    val target = DrawingReader.exchange(request) { it as? JSONObject } ?: return@quietly null
    if (active()) "/dev/t3/${segment(target.text("executorId"))}/${segment(target.text("threadId"))}" else null
}

/** A local agent can be openable before its computer advertises it. Only a foreign or unscoped link needs the list. */
internal fun T3SessionModel.followThread(href: String) {
    val data = detail ?: return
    val epoch = accessEpoch
    val origin = cardJson("executorId" to machine, "threadId" to thread, "environmentId" to data.text("environmentId"))
    val fields = mapOf("href" to href, "origin" to origin)
    linkTask?.cancel()
    linkTask = scope.launch {
        val target = quietly {
            ask("destination", fields) { it as? JSONObject } ?: run {
                val machines = session.page(DEV_T3_LISTS).optJSONArray("data") ?: JSONArray()
                ask("destination", fields + ("machines" to machines)) { it as? JSONObject }
            }
        }
        if (!session.active() || epoch != accessEpoch) return@launch
        if (target == null) {
            trouble = session.dev("detail.unavailable.source_unavailable")
            return@launch
        }
        val address = "/dev/t3/${segment(target.text("executorId"))}/${segment(target.text("threadId"))}"
        if (address != route) session.open(address)
    }
}
