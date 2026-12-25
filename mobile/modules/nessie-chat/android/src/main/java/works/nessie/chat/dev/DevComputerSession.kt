package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

import androidx.compose.ui.platform.LocalContext
import java.util.UUID
import kotlinx.coroutines.delay

@Composable
internal fun DevComputerSession(session: PageSession, machine: String, id: String) {
    val actions = rememberActions()
    val base = "/api/v1/executors/${segment(machine)}/coding-sessions/${segment(id)}"
    val source = session.uri.getQueryParameter("source").orEmpty()
    val read = devSnapshotRead(session, "$base/view?conversation=1&source=$source", actions.version) {
        val admission = session.get(cardQuery("$base/detail", "sourceHint" to source))
        val identity = admission.obj("identity")
        if (admission.text("state") != "native" || identity.text("executorId") != machine ||
            identity.text("sessionId") != id || (source.isNotEmpty() && source != identity.text("source"))) {
            throw PageFailure("HTTP_403")
        }
        session.get("$base/view?conversation=1")
    }
    RefreshVisiblePage(session, read.loading, 5_000L, actions::refresh)
    val data = read.value ?: JSONObject()
    val chat = data.obj("conversation")
    val allowed = data.optBoolean("canInteract") && data.optBoolean("online") && !read.failed
    val requests = chat.rows("requests")
    val computer = data.text("executorLabel")
    val scope = rememberCoroutineScope()
    val drafts = rememberClientDraftStore(session, "coding-session:${JSONArray(listOf(machine, id))}")
    val model = remember(session.route.owner, base) {
        DevSessionModel(session, base, scope, drafts, actions::refresh)
    }
    LaunchedEffect(model) { model.restore() }
    val context = DevSessionContext(
        session, base, computer, DevSessionNotice.program(data.obj("session").text("agent")),
        canInteract = data.optBoolean("canInteract") && !data.optBoolean("restored") && !read.failed,
        online = data.optBoolean("online") && !read.failed, model = model, refresh = actions::refresh,
    )
    LaunchedEffect(model.composer.settledId) {
        if (model.composer.settledId.isEmpty()) return@LaunchedEffect
        model.settled()
        actions.refresh()
    }
    DevScreen(session, data.obj("session").text("title").ifBlank { session.dev("chat.title") }, actions, bottomBar = {
        if (context.canTakeInput(chat)) NessieCard { DevSessionComposer(context, chat) }
    }) {
        DevReadResult(session, read, actions, "chat.error") {
            DevSessionHeader(session, data)
            if (!data.optBoolean("restored") && !read.failed) {
                DevSessionAccess(session, machine, id, base, data.optBoolean("canShare"), actions)
            }
            if (chat.optBoolean("truncated")) NessieNotice(session.dev("chat.recent", "computer" to computer))
            if (data.optInt("transcriptVersion") == 2) {
                DevTranscript(session, actions, "$base/transcript", data.optBoolean("restored"), model,
                    empty = requests.isEmpty())
            } else if (!data.isNull("conversation")) {
                chat.rows("messages").forEach { row ->
                    row.rows("parts").forEach { part ->
                        DevTranscriptEntry(
                            session, part.text("kind"), row.text("role"), part.text("name"), part.text("text"),
                            row.text("at"))
                    }
                }
                if (chat.rows("messages").isEmpty() && requests.isEmpty()) CardText(session.dev("chat.empty"))
            } else DevTerminalView(data.obj("screen").text("ansi"))
            DevSessionRequests(context, requests)
            DevSessionReceipt(context)
            if (!context.canTakeInput(chat) && read.value != null) {
                val word = when {
                    context.canInteract -> "chat.unavailable"
                    context.online -> "chat.readOnly"
                    else -> "monitor.offline"
                }
                NessieNotice(session.dev(word, "computer" to computer))
            }
        }
    }
}

@Composable
private fun DevTranscript(
    session: PageSession, actions: PageActions, path: String, restored: Boolean, model: DevSessionModel,
    empty: Boolean,
) {
    val context = LocalContext.current
    var continuation by remember { mutableIntStateOf(0) }
    val read = devSnapshotRead(session, path, actions.version + continuation, cacheOnly = restored) {
        val cursor = DevSnapshots.read(context, session, path)?.optLong("cursor") ?: 0L
        session.get("$path?after=$cursor")
    }
    if (read.failed) NessieErrorState(session.dev("chat.transcript.error"), onRetry = actions::refresh,
        layout = NessieStateLayout.Inline)
    if (read.loading && read.value == null) NessieSpinner(label = session.dev("chat.transcript.loading"))
    read.value?.let { page ->
        LaunchedEffect(page) {
            model.delivered += page.rows("events").map { it.obj("entry").text("inputId") }.filter { it.isNotEmpty() }
        }
        if (page.optLong("oldest") > 0) {
            CardText(session.dev("chat.transcript.expired"), color = NessieColorRole.InkMuted)
        }
        if (empty && page.rows("events").isEmpty()) CardText(session.dev("chat.empty"))
        LaunchedEffect(read.loading, page) {
            if (!restored && !read.loading && !read.failed && page.optBoolean("more")) {
                delay(100)
                continuation++
            }
        }
        val entries = remember(page) { devTranscriptRows(page) }
        entries.forEach { row ->
            key(row.key) {
                val entry = row.entry
                DevTranscriptEntry(
                    session, entry.text("kind"), entry.text("role"), entry.text("name"), entry.text("text"), row.at,
                    entry.optInt("turn"))
            }
        }
    }
}

private class DevTranscriptRow(val key: String, val entry: JSONObject, val at: String)

/** A streamed transcript's events as the rows the web draws: one per entry, a turn's edges included. */
private fun devTranscriptRows(page: JSONObject): List<DevTranscriptRow> {
    val rows = linkedMapOf<String, DevTranscriptRow>()
    page.rows("events").forEach { event ->
        val entry = event.obj("entry")
        val key = entry.id.ifEmpty { "seq:${event.optLong("seq")}" }
        val prefix = if (entry.text("mode") == "append") rows[key]?.entry?.text("text").orEmpty() else ""
        rows[key] = DevTranscriptRow(
            key, JSONObject(entry.toString()).put("text", prefix + entry.text("text")), event.text("at"))
    }
    return rows.values.toList()
}
