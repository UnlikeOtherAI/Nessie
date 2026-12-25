package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

/** Fetch history under the current thread grant. Only merge streamed activity
 * while the server still lets this viewer inspect the run. */
@Composable
internal fun ConversationActivity(
    session: PageSession, route: ConversationRoute, id: String, live: JSONObject?,
    agents: List<JSONObject>, people: Map<String, JSONObject>, close: () -> Unit,
) {
    val copy = session.copy
    val actions = rememberActions()
    val key = Triple(route.thread, id, LocalGrantRevision.current)
    var record by remember(key) { mutableStateOf<JSONObject?>(null) }
    var problem by remember(key) { mutableStateOf<String?>(null) }
    LaunchedEffect(key, actions.version) {
        problem = null
        var failures = 0
        while (session.active()) {
            try {
                // The loop is faster than the cache's fresh window, so it asks the server each time.
                val next = withContext(PageReadMode(forceNetwork = true)) {
                    session.get("${route.threadApi}/runs/${segment(id)}/thinking")
                }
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
        val runAgent = agents.firstOrNull { it.id == snapshot.obj("run").text("agentId") }
        val agentName = runAgent?.conversationLabel()?.ifEmpty { null } ?: copy("Agent")
        if (snapshot.optBoolean("truncated")) NessieNotice(copy("child.thoughtProcess.truncated"))
        RunStartedBy(session, id) { path ->
            close()
            session.open(path)
        }
        Thinking.record(copy, entries).forEach { item ->
            ThoughtEntry(session, item, agents, people) { message ->
                close()
                session.open(route.messagePath(message, route.root))
            }
        }
        ThoughtSteering(
            session, id, snapshot, agentName, people[session.route.user],
            canSteer = snapshot.text("steeringRequesterUserId") == session.route.user && status == "running",
        )
        // Recorded when the run ends, so it joins the finished record only.
        if (status !in setOf("running", "queued")) RunTimingSection(session, id)
    }
}

/**
 * One line of the record: a person's message where the run read it, a tool call with what it returned, or the
 * agent's own words.
 */
@Composable
private fun ThoughtEntry(
    session: PageSession, item: JSONObject, agents: List<JSONObject>, people: Map<String, JSONObject>,
    jump: (String) -> Unit,
) {
    val copy = session.copy
    val content = item.text("content")
    when (item.text("kind")) {
        "message" -> {
            val agent = item.text("authorAgentId")
            val user = item.text("authorUserId")
            val record = if (agent.isNotEmpty()) agents.firstOrNull { it.id == agent } else people[user]
            val name = record?.conversationLabel()?.ifEmpty { null }
                ?: copy(if (agent.isNotEmpty()) "Agent" else "Someone")
            val message = item.text("messageId")
            ThoughtPersonRow(session, name, record, agent.isNotEmpty(), user, content) {
                if (message.isNotEmpty()) NessieLink(copy("Jump to message"), onClick = { jump(message) })
            }
        }
        "tool" -> {
            NessieText(content, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
            item.rows("attachments").forEach { image ->
                ConversationFile(session, cardJson("id" to image.text("attachmentId"),
                    "filename" to image.text("filename"), "mimeType" to image.text("mimeType"),
                    "sizeBytes" to image.optLong("byteLength")))
            }
        }
        else -> if (content.isNotEmpty()) NessieText(content, selectable = true)
    }
}
