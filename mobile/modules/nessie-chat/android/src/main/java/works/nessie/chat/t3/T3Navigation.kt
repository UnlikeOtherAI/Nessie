package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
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

internal data class T3LinkedThread(val title: String, val glyph: String, val color: String, val project: String)
internal val LocalT3ThreadLinks = compositionLocalOf { emptyMap<String, T3LinkedThread>() }

private fun T3SessionModel.origin(environment: String) =
    cardJson("executorId" to machine, "threadId" to thread, "environmentId" to environment)

/** Only a visible conversation with inline links needs titles. One list covers all links, without fetching a child. */
@Composable
internal fun rememberT3ThreadLinks(model: T3SessionModel): Map<String, T3LinkedThread> {
    val hrefs = model.drawing?.threadLinks.orEmpty()
    val environment = model.detail?.text("environmentId").orEmpty()
    if (hrefs.isEmpty() || environment.isEmpty() || !model.currentRead) return emptyMap()
    val visible = visibleReadKey() ?: return emptyMap()
    val actions = rememberActions()
    val read = devT3Lists(model.session, null, actions)
    RefreshVisiblePage(model.session, read.loading, 30_000L, actions::refresh)
    if (read.failed || read.accessLost || read.denied) return emptyMap()
    val machines = read.value?.optJSONArray("data") ?: return emptyMap()
    var links by remember(model, visible, environment, model.accessEpoch) {
        mutableStateOf(emptyMap<String, T3LinkedThread>())
    }
    LaunchedEffect(model, visible, environment, model.accessEpoch, machines, read.loading, hrefs) {
        if (read.loading) return@LaunchedEffect
        val fields = mapOf("machines" to machines, "hrefs" to JSONArray(hrefs), "origin" to model.origin(environment))
        links = quietly {
            model.ask("threadLabels", fields) { value ->
                val labels = value as? JSONObject ?: return@ask null
                labels.keys().asSequence().associateWith { key ->
                    val item = labels.obj(key)
                    T3LinkedThread(item.text("title"), item.text("glyph"), item.text("color"), item.text("project"))
                }
            }
        }.orEmpty()
    }
    return links
}

/** An explicitly local agent can be openable before its computer advertises it. */
internal fun T3SessionModel.followThread(href: String) {
    val data = detail ?: return
    val epoch = accessEpoch
    val fields = mapOf("href" to href, "origin" to origin(data.text("environmentId")))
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
