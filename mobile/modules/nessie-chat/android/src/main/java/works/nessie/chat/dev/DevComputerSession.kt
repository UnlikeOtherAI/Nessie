package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.ui.platform.LocalContext
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONArray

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
    val requests = chat.rows("requests").filter { it.text("status") == "pending" && it.optBoolean("answerable") }
    val mode = chat.text("sendMode")
    val computer = data.text("executorLabel")
    var receipt by remember { mutableStateOf("") }
    var draft by remember { mutableStateOf("") }
    var pending by remember { mutableStateOf("") }
    val busy = actions.busy != null || pending.isNotBlank()
    fun receive(value: JSONObject) {
        receipt = value.text("state")
        pending = if (receipt == "pending") value.id else ""
        if (receipt != "pending") actions.refresh()
    }
    fun submit(kind: String, answer: JSONObject? = null) {
        if (busy || !allowed) return
        val action = UUID.randomUUID().toString()
        val body = cardJson("id" to action, "kind" to kind)
        if (answer != null) body.put("answer", answer)
        else if (kind != "interrupt") body.put("message", draft.trim())
        actions.submitRecovering(action, {
            pending = action
            session.dev("chat.delivery.outcome_unknown", "computer" to computer)
        }) {
            val response = session.post("$base/actions", body)
            if (body.has("message") && response.text("state") in setOf("pending", "accepted")) draft = ""
            receive(response)
        }
    }
    LaunchedEffect(pending, session.route.owner, LocalGrantRevision.current) {
        val action = pending
        while (action.isNotBlank() && pending == action && session.active()) {
            delay(2_000L)
            try {
                val response = session.get("$base/actions/$action")
                if (response.id == action) receive(response)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (error: Exception) {
                receipt = "outcome_unknown"
                if (error is PageFailure && error.code in setOf("HTTP_403", "HTTP_404", "HTTP_410")) pending = ""
            }
        }
    }
    DevScreen(session, data.obj("session").text("title").ifBlank { session.dev("chat.title") }, actions, bottomBar = {
        if (allowed) NessieCard {
            if (chat.optBoolean("canInterrupt")) NessieButton(session.dev("chat.interrupt"),
                enabled = !busy, onClick = { submit("interrupt") })
            if (mode.isNotEmpty() && requests.none { it.text("kind") == "secret" }) {
                NessieComposer(draft, { if (!busy) draft = it }, session.devWord("chat.send", mode),
                    isBusy = busy, canSend = !busy && draft.isNotBlank() && draft.length <= 32_000,
                    onSend = { submit(mode) })
            }
        }
    }) {
        DevReadResult(session, read, actions, "chat.error") {
            CardText(computer)
            if (!data.optBoolean("restored") && !read.failed) {
                DevSessionAccess(session, machine, id, base, data.optBoolean("canShare"), actions)
            }
            if (data.optInt("transcriptVersion") == 2) {
                DevTranscript(session, actions, "$base/transcript", data.optBoolean("restored"))
            } else if (!data.isNull("conversation")) {
                chat.rows("messages").forEach { row ->
                    DevChatMessage(session, row.text("role"), "", row.rows("parts").joinToString("\n") { it.text("text") })
                }
            } else SelectionContainer { NessieText(data.obj("screen").text("ansi"), role = NessieTextRole.Mono) }
            if (receipt.isNotBlank()) NessieNotice(session.dev("chat.delivery.$receipt", "computer" to computer))
            if (allowed) requests.forEach { request -> key(request.id) {
                DevAnswer(session, request, !busy) { answer -> submit("answer", answer) }
            } }
            else NessieNotice(session.dev(if (data.optBoolean("online")) "chat.readOnly" else "monitor.offline", "computer" to computer))
        }
    }
}

@Composable
private fun DevChatMessage(session: PageSession, role: String, kind: String, text: String) {
    val author = if (role.isEmpty()) session.devWord("chat.part", kind) else session.devWord("chat.role", role)
    NessieCard {
        NessieCardHeader(author)
        SelectionContainer { CardText(text) }
    }
}

@Composable
private fun DevTranscript(session: PageSession, actions: PageActions, path: String, restored: Boolean) {
    val context = LocalContext.current
    var continuation by remember { mutableIntStateOf(0) }
    val read = devSnapshotRead(session, path, actions.version + continuation, cacheOnly = restored) {
        val cursor = DevSnapshots.read(context, session, path)?.optLong("cursor") ?: 0L
        session.get("$path?after=$cursor")
    }
    DevReadResult(session, read, actions, "chat.error") { page ->
        LaunchedEffect(read.loading, page) {
            if (!restored && !read.loading && !read.failed && page.optBoolean("more")) {
                delay(100)
                continuation++
            }
        }
        val entries = remember(page) {
            val rows = linkedMapOf<String, JSONObject>()
            page.rows("events").forEach { event ->
                val entry = event.obj("entry")
                if (entry.id.isNotBlank()) {
                    val prefix = if (entry.text("mode") == "append") rows[entry.id]?.text("text").orEmpty() else ""
                    rows[entry.id] = JSONObject(entry.toString()).put("text", prefix + entry.text("text"))
                }
            }
            rows.values.toList()
        }
        entries.forEach { DevChatMessage(session, it.text("role"), it.text("kind"), it.text("text")) }
    }
}

@Composable
private fun DevAnswer(session: PageSession, request: JSONObject, enabled: Boolean, send: (JSONObject) -> Unit) {
    val kind = request.text("kind")
    val selected = remember { mutableStateMapOf<String, List<String>>() }
    val custom = remember { mutableStateMapOf<String, String>() }
    var secret by remember { mutableStateOf("") }
    fun values(question: JSONObject): List<String> {
        val options = selected[question.id].orEmpty()
        val value = custom[question.id].orEmpty()
        if (value.isBlank()) return options
        return if (question.optBoolean("multiSelect")) options + value else listOf(value)
    }
    NessieCard {
        NessieCardHeader(request.text("title"))
        listOf("justification", "command", "cwd", "tool", "input", "diff").forEach { name ->
            if (request.text(name).isNotEmpty()) SelectionContainer { CardText(request.text(name)) }
        }
        request.rows("files").forEach { CardText(it.text("path")) }
        request.cardStrings("decisions").forEach { decision ->
            val prefix = if (kind == "permission") "allow." else "approve."
            val suffix = if (decision.startsWith("accept")) prefix + decision else decision
            NessieButton(session.dev("request.decision.$suffix"), enabled = enabled, onClick = {
                send(cardJson("requestId" to request.id, "decision" to decision))
            })
        }
        if (kind == "secret") {
            NessieTextField(secret, { secret = it }, session.dev("t3Session.requests.secretTitle"), isSecure = true)
            NessieButton(session.dev("t3Session.requests.submit"), enabled = enabled && secret.isNotEmpty(), onClick = {
                send(cardJson("requestId" to request.id, "secret" to secret))
                secret = ""
            })
        }
        val questions = request.rows("questions")
        questions.forEach { question ->
            CardText(question.text("question"))
            val id = question.id
            question.rows("options").forEach { option ->
                val label = option.text("label")
                NessieChoiceRow(label, isSelected = label in values(question), onClick = {
                    val old = selected[id].orEmpty()
                    if (!question.optBoolean("multiSelect")) {
                        custom.remove(id)
                        selected[id] = listOf(label)
                    } else selected[id] = if (label in old) old - label else old + label
                })
            }
            if (question.optBoolean("allowCustomAnswer")) {
                NessieTextField(custom[id].orEmpty(), { custom[id] = it }, session.dev("t3Session.requests.answerPlaceholder"),
                    isSecure = question.optBoolean("secret"))
            }
        }
        if (questions.isNotEmpty()) NessieButton(session.dev("t3Session.requests.submit"),
            enabled = enabled && questions.all { values(it).isNotEmpty() }, onClick = {
                val answers = JSONArray(questions.map { cardJson("questionId" to it.id, "values" to JSONArray(values(it))) })
                send(cardJson("requestId" to request.id, "answers" to answers))
                custom.clear()
            })
    }
}
