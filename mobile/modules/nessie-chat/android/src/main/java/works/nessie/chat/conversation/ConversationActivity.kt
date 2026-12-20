package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** Fetch history under the current thread grant. Only merge streamed activity
 * while the server still lets this viewer inspect the run. */
@Composable
internal fun ConversationActivity(
    session: PageSession, route: ConversationRoute, id: String, live: JSONObject?, close: () -> Unit,
) {
    val copy = session.copy
    val actions = rememberActions()
    val key = Triple(route.thread, id, LocalGrantRevision.current)
    var record by remember(key) { mutableStateOf<JSONObject?>(null) }
    var problem by remember(key) { mutableStateOf<String?>(null) }
    var input by remember(id) { mutableStateOf("") }
    var actionId by remember(id, input) { mutableStateOf(UUID.randomUUID().toString()) }
    LaunchedEffect(key, actions.version) {
        problem = null
        var failures = 0
        while (session.active()) {
            try {
                val next = session.get("${route.threadApi}/runs/${segment(id)}/thinking")
                check(next.optJSONObject("run") != null)
                record = next
                failures = 0
                if (next.obj("run").text("status") !in setOf("running", "queued")) break
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) {
                if (error.accessLost) record = null
                failures++
                if (failures >= 3 || (error is PageFailure && error.code in setOf("HTTP_401", "HTTP_403"))) {
                    problem = copy(if (error.accessLost) "This thought process isn’t available to you."
                        else "Could not load the thought process.")
                    break
                }
            }
            delay(1500)
        }
    }
    NessieSheet(copy("Thought process"), true, close) {
        problem?.let { NessieErrorState(it, onRetry = actions::refresh) }
        val snapshot = record
        if (snapshot == null) {
            if (problem == null) NessieSpinner(label = copy("Loading…"))
            return@NessieSheet
        }
        val status = snapshot.obj("run").text("status")
        val entries = snapshot.rows("entries").toMutableList()
        val seen = entries.map { it.id }.toMutableSet()
        if (status in setOf("running", "queued")) {
            live?.rows("entries")?.filterTo(entries) { it.id.isNotBlank() && seen.add(it.id) }
        }
        if (entries.isEmpty()) PageNote(copy(if (status in setOf("running", "queued"))
            "No thought process recorded yet." else "No thought process was recorded."))
        entries.forEach { item ->
            val content = item.text("content")
            if (content.isNotEmpty()) NessieText(content, selectable = true)
            else if (item.text("kind") == "message") PageNote(copy("Reading new messages…"))
        }
        if (snapshot.text("steeringRequesterUserId") == session.route.user && status == "running") {
            actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            NessieComposer(input, { input = it }, copy("Add a thought"), isBusy = actions.busy != null,
                canSend = input.isNotBlank() && actions.busy == null, onSend = {
                    val body = JSONObject().put("content", input.trim()).put("id", actionId)
                    actions.submit(id, copy("Try again")) {
                        session.post("/api/v1/agents/runs/${segment(id)}/steer", body)
                        input = ""
                        actionId = UUID.randomUUID().toString()
                        actions.refresh()
                    }
                })
        }
    }
}
