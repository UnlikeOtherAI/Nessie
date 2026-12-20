package works.nessie.chat

import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

private data class DevLocalThread(val machine: JSONObject, val thread: JSONObject) {
    val target get() = "/dev/t3/${segment(machine.text("executorId"))}/${segment(thread.id)}"
    val section get() = thread.text("section").ifBlank { if (thread.optBoolean("running")) "working" else "active" }
}

@Composable
internal fun DevOtherSessions(session: PageSession, other: List<JSONObject>, actions: PageActions) {
    val path = "$DEV_API/machines/t3-sessions"
    var revision by remember(session.route.owner) { mutableIntStateOf(0) }
    val read = readPageWithPolicy(session.route.owner to path, actions.version + revision, clearOnAccessLoss = true) {
        session.page(path).rows("data")
    }
    LaunchedEffect(read.loading, revision) {
        if (!read.loading) {
            val waiting = read.value.orEmpty().any { it.optBoolean("enabled") && it.isNull("snapshot") }
            delay(if (waiting) 3_000L else 10_000L)
            if (session.active()) revision++
        }
    }
    if (read.failed) NessieErrorState(session.copy("dev.t3.loadError"), onRetry = actions::refresh,
        layout = NessieStateLayout.Inline)
    val threads = read.value.orEmpty().filter {
        it.optBoolean("enabled") && it.optBoolean("available") && !it.optBoolean("serviceOnly") &&
            it.text("executorId").isNotBlank()
    }.flatMap { machine ->
        machine.obj("snapshot").rows("rows").filter { it.id.isNotBlank() }.map { DevLocalThread(machine, it) }
    }.sortedByDescending { it.thread.text("updatedAt") }.distinctBy { it.target }

    listOf("active", "working", "snoozed", "settled").forEach { group ->
        val rows = threads.filter { it.section == group || group == "active" && it.section == "pinned" }
        if (rows.isNotEmpty()) key(group) {
            var expanded by remember { mutableStateOf(group != "snoozed") }
            var limit by remember { mutableIntStateOf(25) }
            NessieCard {
                if (group != "active") {
                    NessieButton(session.copy("dev.t3.group.$group") + " · " + rows.size,
                        onClick = { expanded = !expanded })
                }
                if (expanded) {
                    val shown = if (group == "settled") rows.take(limit) else rows
                    shown.forEach { item ->
                        val thread = item.thread
                        val status = thread.text("status").ifEmpty { if (thread.optBoolean("running")) "working" else "ready" }
                        val pulls = thread.optInt("pullRequestCount")
                        NessieListRow(thread.text("title").ifBlank { session.copy("dev.t3.untitled") },
                            subtitle = devDetails(session.copy("dev.t3.status.$status"), item.machine.text("label"),
                                thread.text("projectTitle"), thread.text("branch"), thread.text("provider"), thread.text("model"),
                                if (pulls > 0) session.copy("dev.t3.pullRequests", pulls) else ""),
                            subtitleLines = Int.MAX_VALUE, meta = session.copy.date(thread.text("updatedAt")),
                            accessory = NessieRowAccessory.Chevron, onClick = { session.open(item.target) })
                    }
                    if (shown.size < rows.size) NessieButton(session.copy("Load more"), onClick = { limit += 25 })
                }
            }
        }
    }
    if (other.isNotEmpty()) NessieCard {
        NessieCardHeader(session.dev("native.otherSessions.title"))
        other.forEach { DevSessionRow(session, it, it.text("watchPath")) }
    }
}

private data class DevSteer(val id: String, val text: String, val at: String, val notified: Boolean)

@Composable
internal fun DevT3(session: PageSession, machine: String, thread: String) {
    val path = "/api/v1/executors/${segment(machine)}/t3-sessions/${segment(thread)}"
    val store = rememberClientDraftStore(session, "dev/steer/$path")
    RestoredClientRequest(session, store) { saved -> DevSession(session, machine, thread, path, store, saved) }
}

@Composable
private fun DevSession(
    session: PageSession, machine: String, thread: String, path: String, store: ClientDraftStore, saved: JSONObject?,
) {
    val actions = rememberActions()
    val read = devRead(session, path, actions) { 10_000L }
    val detail = read.value
    val current = detail?.obj("session")
    val run = detail?.rows("runs")?.lastOrNull {
        it.text("status") in setOf("preparing", "starting", "running", "waiting")
    }?.id?.takeIf { it.isNotBlank() }
    val environment = detail?.text("environmentId")
    var earlier by remember(path, environment) { mutableStateOf(emptyList<JSONObject>()) }
    var previous by remember(path, environment) { mutableStateOf(emptyList<JSONObject>()) }
    var cursor by remember(path, environment) { mutableStateOf<String?>(null) }
    LaunchedEffect(detail) {
        val latest = detail?.rows("messages").orEmpty()
        val start = previous.indexOfFirst { it.id == latest.firstOrNull()?.id }
        if (detail?.optBoolean("hasMoreHistory") != true || (previous.isNotEmpty() && start < 0)) {
            earlier = emptyList()
            cursor = null
        } else if (start > 0) {
            earlier = (earlier + previous.take(start)).distinctBy { it.id }
        }
        previous = latest
    }
    val title = current?.text("title")?.ifBlank { null } ?: session.copy("dev.t3.title")
    val canSend = detail?.optBoolean("canSend") == true && !read.failed
    val launching = detail?.obj("launchingAgent")?.text("name").orEmpty()
    var draft by remember { mutableStateOf(saved?.text("message").orEmpty()) }
    var selection by remember { mutableStateOf(saved?.let { it.text("provider") to it.text("model") }) }
    var drawer by remember { mutableStateOf("") }
    var sent by remember { mutableStateOf(emptyList<DevSteer>()) }
    var attempt by remember { mutableStateOf(saved) }
    val providers = detail?.rows("providers").orEmpty().flatMap { row ->
        val provider = row.text("provider")
        row.cardStrings("models").filter(String::isNotBlank).ifEmpty { listOf("") }.map { provider to it }
    }.filter { it.first.isNotBlank() }
    val model = detail?.obj("thread")?.obj("modelSelection")
    val initial = current?.let { model?.text("instanceId").orEmpty().ifEmpty { it.text("provider") } to
        model?.text("model").orEmpty().ifEmpty { it.text("model") } }
    val chosen = selection?.takeIf { it in providers } ?: initial?.takeIf {
        it.first.isNotBlank() && (providers.isEmpty() || it in providers)
    } ?: providers.firstOrNull() ?: if (canSend) "" to "" else null
    val pendingChoice = attempt?.takeIf { it.has("model") }?.let { it.text("provider") to it.text("model") }
    val enabled = canSend && actions.busy == null && chosen != null && (pendingChoice == null || chosen == pendingChoice)
    fun discardAttempt() {
        if (attempt == null) return
        attempt = null
        store.enqueueEdit(JSONObject())
    }
    DevScreen(session, title, actions, bottomBar = {
        if (detail != null) NessieCard {
            if (providers.isNotEmpty() && chosen != null) {
                val index = providers.indexOf(chosen).toString()
                DevChoice(session.copy("dev.t3.provider"), index,
                    providers.mapIndexed { i, value -> i.toString() to devDetails(value.first, value.second) },
                    canSend && actions.busy == null) {
                    selection = providers[it.toInt()]
                    if (pendingChoice != selection) discardAttempt()
                }
            }
            if (canSend && run != null) NessieButton(session.copy("Stop"), onClick = {
                actions.submit("stop", session.copy("dev.t3.sendError")) {
                    session.post("$path/interrupt", cardJson("runId" to run))
                    actions.refresh()
                }
            })
            NessieComposer(draft, { value ->
                if (canSend && actions.busy == null) {
                    if (value.trim() != attempt?.text("message")) discardAttempt()
                    draft = value
                }
            },
                session.copy(if (canSend) "dev.t3.ask" else "dev.t3.readOnly"),
                canSend = enabled && draft.isNotBlank() && draft.trim().length <= 32_000, isBusy = actions.busy != null, onSend = {
                if (!enabled || draft.isBlank() || draft.trim().length > 32_000) return@NessieComposer
                val choice = chosen ?: return@NessieComposer
                val text = draft.trim()
                val payload = attempt ?: cardJson("message" to text, "steer" to (run != null),
                    "clientActionId" to UUID.randomUUID().toString()).apply {
                    if (run != null) put("targetRunId", run)
                    if (choice.first.isNotBlank()) put("provider", choice.first)
                    if (selection != null && choice.second.isNotBlank()) put("model", choice.second)
                }
                val actionId = payload.text("clientActionId")
                attempt = payload
                actions.submit("send", session.copy("dev.t3.sendError")) {
                    store.save(payload)
                    val result = session.post("$path/send", payload)
                    if (!result.optBoolean("delivered")) throw PageFailure("STEER_NOT_DELIVERED")
                    store.clear()
                    sent = sent + DevSteer(actionId, text, result.text("steeredAt"),
                        result.optInt("notifiedAgents") > 0)
                    draft = ""
                    attempt = null
                    actions.refresh()
                }
            })
        }
    }) {
        DevReadResult(session, read, actions, "log.loadError") { data ->
            val item = data.obj("session")
            val label = data.text("machineLabel")
            CardText(devDetails(item.text("projectTitle"), label))
            NessieButtonRow {
                listOf("terminal", "branches", "workspace").forEach { name ->
                    NessieButton(session.copy("dev.t3.$name"), onClick = { drawer = if (drawer == name) "" else name })
                }
            }
            val environment = data.text("environmentId")
            val external = if (environment.isBlank()) "" else {
                "https://app.t3.codes/threads/${segment(environment)}/${segment(thread).replace(".", "%2E")}"
            }
            if (drawer.isNotBlank()) NessieCard {
                NessieCardHeader(session.copy("dev.t3.$drawer"))
                when (drawer) {
                    "terminal" -> {
                        CardText(thread.take(12))
                        CardLink(session, session.copy("dev.t3.openComputer"), devMachinePath(machine))
                        CardLink(session, session.dev("ticket.openInT3"), external)
                    }
                    "branches" -> {
                        CardText(item.text("branch").ifBlank { session.copy("dev.t3.defaultBranch") })
                        if (item.optInt("pullRequestCount") > 0) {
                            NessieText(session.copy("dev.t3.pullRequests", item.optInt("pullRequestCount")))
                        }
                        CardLink(session, session.copy("dev.t3.inspectDiff"), external)
                    }
                    "workspace" -> {
                        CardText(item.text("projectTitle"))
                        CardLink(session, session.copy("dev.t3.openFiles"), external)
                    }
                }
                NessieButton(session.copy("Close"), onClick = { drawer = "" })
            }
            if (launching.isNotEmpty()) NessieNotice(session.copy("dev.t3.managed", launching, launching))
            val before = cursor ?: data.text("historyCursor")
            if (before.isNotBlank() && data.optBoolean("hasMoreHistory")) {
                NessieLoadMore(
                    if (actions.busy == "history") NessiePagingState.Loading else NessiePagingState.More,
                    {
                        actions.submit("history", session.dev("log.loadError")) {
                            val page = session.get(cardQuery("$path/history", "cursor" to before))
                            earlier = (page.rows("messages") + earlier).distinctBy { it.id }
                            cursor = if (page.optBoolean("hasMoreHistory")) page.text("nextCursor") else ""
                        }
                    },
                    title = session.copy("Earlier messages"),
                )
            }
            val latest = data.rows("messages")
            val seen = latest.map { it.id }.toSet()
            val messages = earlier.filterNot { it.id in seen } + latest
            val pending = sent.filter { local ->
                messages.none { it.text("kind") == "user" && it.text("text").trim() == local.text &&
                    (it.text("at") == local.at || (parseTime(it.text("at"))?.time ?: 0L) >=
                        (parseTime(local.at)?.time ?: Long.MAX_VALUE)) }
            }
            if (messages.isEmpty() && pending.isEmpty()) {
                NessieText(session.copy(if (canSend) "dev.t3.emptyWritable" else "dev.t3.emptyReadOnly", label))
            }
            messages.forEach { message ->
                DevT3Message(session, message.text("text"), message.text("at"), message.text("kind") == "user", "")
            }
            pending.forEach { entry -> key(entry.id) {
                DevT3Message(session, entry.text, entry.at, true, devDetails(session.copy("dev.t3.steer"),
                    if (entry.notified && launching.isNotEmpty()) session.copy("dev.t3.notified", launching) else ""))
            } }
        }
    }
}

@Composable
private fun DevT3Message(session: PageSession, text: String, at: String, user: Boolean, meta: String) {
    val author = session.copy(if (user) "You" else "dev.t3.title")
    NessieMessageRow(author, session.copy.date(at), avatar = { NessieAvatar(author) },
        note = meta.ifBlank { null }, content = { SelectionContainer { CardText(text) } })
}
