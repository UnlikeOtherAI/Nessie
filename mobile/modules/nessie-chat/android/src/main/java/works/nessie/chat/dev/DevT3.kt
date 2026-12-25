package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

internal data class DevLocalThread(val machine: JSONObject, val thread: JSONObject) {
    val target get() = "/dev/t3/${segment(machine.text("executorId"))}/${segment(thread.id)}"
    val open get() = section !in setOf("archived", "settled", "snoozed")
    val section: String get() {
        for (key in listOf("archived", "settled", "snoozed", "pinned", "working")) {
            if (thread.optBoolean(key) || thread.text("section") == key) return key
        }
        if (thread.optBoolean("running")) return "working"
        return thread.obj("group").text("name").let { if (it.isEmpty()) "active" else "group:$it" }
    }
}

/** Every computer's last known T3 list. A computer that is not answering keeps the one it sent. */
@Composable
internal fun devT3Lists(session: PageSession, machine: String?, actions: PageActions): Read<JSONObject> {
    val path = cardQuery("$DEV_API/machines/t3-sessions", "executorId" to machine.orEmpty())
    var revision by remember(session.route.owner) { mutableIntStateOf(0) }
    val read = devSnapshotRead(session, path, actions.version + revision) {
        val etag = DevSnapshots.etagFor(session, path)
        val cached = DevSnapshots.cachedSync(session, path)
        if (etag != null && cached != null) session.pageConditional(path, etag) ?: cached
        else session.pageConditional(path, null) ?: session.page(path)
    }
    // The Work feed already refreshes these rows. Poll faster only until the first snapshot arrives.
    val waiting = read.value?.rows("data").orEmpty().any {
        it.optBoolean("enabled") && it.optBoolean("available") &&
            (it.isNull("snapshot") || it.optBoolean("refreshing"))
    }
    if (waiting) RefreshVisiblePage(session, read.loading, 3_000L) { revision++ }
    return read
}

internal fun devT3Threads(lists: JSONObject?): List<DevLocalThread> = lists?.rows("data").orEmpty().filter {
    it.optBoolean("enabled") && !it.optBoolean("serviceOnly") && it.text("executorId").isNotBlank()
}.flatMap { machine ->
    machine.obj("snapshot").rows("rows").filter { it.id.isNotBlank() }.map { DevLocalThread(machine, it) }
}.sortedByDescending { it.thread.text("updatedAt") }.distinctBy { it.target }

/** Why there is no row to show, most useful reason first. */
private fun devT3Empty(lists: List<JSONObject>): String {
    val shown = lists.filter { it.optBoolean("enabled") && !it.optBoolean("serviceOnly") }
    val answering = shown.filter { it.optBoolean("available") }
    return when {
        shown.isEmpty() -> if (lists.any { it.optBoolean("enabled") }) "executors.localT3.serviceOnly" else "nav.t3Off"
        answering.any { it.isNull("snapshot") } -> "executors.localT3.waiting"
        answering.isEmpty() -> "executors.localT3.paused"
        else -> "executors.localT3.empty"
    }
}

@Composable
internal fun DevT3Sessions(session: PageSession, machine: String?, actions: PageActions) =
    DevT3Rows(session, devT3Lists(session, machine, actions), actions)

@Composable
internal fun DevT3Rows(session: PageSession, read: Read<JSONObject>, actions: PageActions) {
    if (read.failed) NessieErrorState(session.copy("dev.t3.loadError"), onRetry = actions::refresh,
        layout = NessieStateLayout.Inline)
    if (read.loading && read.value == null) NessieSpinner(label = session.copy("Loading…"))
    val threads = remember(read.value) { devT3Threads(read.value) }
    if (threads.isEmpty()) read.value?.let {
        NessieText(session.dev(devT3Empty(it.rows("data"))), Modifier.padding(horizontal = NessieSpace.s16),
            color = NessieColorRole.InkMuted)
    }

    val groups = threads.map { it.section }.filter { it.startsWith("group:") }.distinct()
    (listOf("pinned", "active", "working") + groups + listOf("snoozed", "settled", "archived")).forEach { group ->
        val rows = threads.filter { it.section == group }
        if (rows.isNotEmpty()) key(group) {
            var expanded by remember { mutableStateOf(group !in setOf("snoozed", "archived", "settled")) }
            var limit by remember { mutableIntStateOf(25) }
            val list: @Composable () -> Unit = {
                val shown = if (group == "settled") rows.take(limit) else rows
                NessieSection { shown.forEach { DevT3Row(session, it) } }
                if (shown.size < rows.size) NessieButton(session.copy("Load more"), onClick = { limit += 25 })
            }
            if (group == "active") list() else {
                val label = when {
                    group.startsWith("group:") -> group.substringAfter(":")
                    group == "pinned" || group == "archived" -> session.dev("t3Organize.$group")
                    else -> session.copy("dev.t3.group.$group")
                }
                NessieDisclosure(label, expanded, { expanded = it }, detail = rows.size.toString()) { list() }
            }
        }
    }
}

@Composable
private fun DevT3Row(session: PageSession, item: DevLocalThread) {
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
    var earlierDetail by remember(session.route.owner, path) { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(read.value) { if (read.value != null) earlierDetail = null }
    val detail = earlierDetail ?: read.value
    val current = detail?.obj("session")
    val run = detail?.rows("runs")?.lastOrNull {
        it.text("status") in setOf("preparing", "starting", "running", "waiting")
    }?.id?.takeIf { it.isNotBlank() }
    val context = androidx.compose.ui.platform.LocalContext.current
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
    NessieScreen(scrolls = false, topBar = {
        NessieTopBar(title = title, leading = NessieBarLeading.Back { session.emit("back") })
    }, bottomBar = {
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
                    sent = sent + DevSteer("nessie-$actionId", text, result.text("steeredAt"),
                        result.optInt("notifiedAgents") > 0)
                    draft = ""
                    attempt = null
                    actions.refresh()
                }
            })
        }
    }) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        val effectiveRead = if (earlierDetail != null) read.copy(value = earlierDetail) else read
        DevReadResult(session, effectiveRead, actions, "log.loadError") { data ->
            val item = data.obj("session")
            val label = data.text("machineLabel")
            val environment = data.text("environmentId")
            val cursor = if (data.optBoolean("hasMoreHistory")) data.text("historyCursor") else ""
            val earlier = {
                actions.submit("history", session.dev("log.loadError")) {
                    val updated = DevSnapshots.earlier(context, session, path, cursor, environment)
                    if (updated != null) earlierDetail = updated else actions.refresh()
                }
            }
            val messages = data.rows("messages")
            val pending = sent.filter { local ->
                messages.none { it.id == local.id }
            }
            var extras by remember(environment, path) { mutableStateOf(data.obj("expandedItems")) }
            val items = devExpandedRows(data, extras)
            val requests = if (canSend && data.optBoolean("bridgeReady")) data.rows("runtimeRequests")
                .filter { it.text("status") == "pending" }.map { it.id }.toSet() else emptySet()
            val received = items.map { it.obj("item").text("messageId") }.toSet()
            key(path, environment) {
                DevT3History(cursor, actions, earlier) {
                    items(pending.filterNot { it.id in received }.asReversed(), key = { "sent:" + it.id }) { entry ->
                        DevT3Message(session, entry.text, entry.at, true, devDetails(session.copy("dev.t3.steer"),
                            if (entry.notified && launching.isNotEmpty()) session.copy("dev.t3.notified", launching) else ""))
                    }
                    if (items.isNotEmpty()) items(items.asReversed(), key = ::devItemKey) { row ->
                        DevT3Item(session, path, row, requests, actions, extras.obj(devItemKey(row))) { cursor ->
                            actions.submit("expand", session.dev("detail.historyFailed")) {
                                val result = DevSnapshots.expand(context, session, path, environment, row, cursor)
                                extras = devExpand(extras, row, cursor, result)
                            }
                        }
                    }
                    else items(messages.asReversed(), key = { "message:" + it.id }) { message ->
                        DevT3Message(session, message.text("text"), message.text("at"), message.text("kind") == "user", "")
                    }
                    if (items.isEmpty() && messages.isEmpty() && pending.isEmpty()) item {
                        NessieText(session.copy(if (canSend) "dev.t3.emptyWritable" else "dev.t3.emptyReadOnly", label))
                    }
                    if (cursor.isNotBlank()) item(key = "history") {
                        NessieLoadMore(
                            if (actions.busy == "history") NessiePagingState.Loading else NessiePagingState.More,
                            earlier, title = session.copy("Earlier messages"),
                        )
                    }
                    item(key = "controls") {
                        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
                            CardText(devDetails(item.text("projectTitle"), label))
                            if (item.optBoolean("canOrganize") && !read.failed) DevT3Tools(session, path, item, actions)
                            NessieButtonRow {
                                listOf("terminal", "branches", "workspace").forEach { name ->
                                    NessieButton(session.copy("dev.t3.$name"), onClick = { drawer = if (drawer == name) "" else name })
                                }
                            }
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
                                if (data.optBoolean("bridgeReady") && !data.optBoolean("restored") &&
                                    (drawer == "branches" || drawer == "workspace" && data.obj("thread").text("worktreePath").isNotBlank())) {
                                    DevInspect(session, path, drawer == "branches", actions)
                                }
                                NessieButton(session.copy("Close"), onClick = { drawer = "" })
                            }
                            if (launching.isNotEmpty()) NessieNotice(session.copy("dev.t3.managed", launching, launching))
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun DevT3Message(session: PageSession, text: String, at: String, user: Boolean, meta: String) {
    val author = session.copy(if (user) "You" else "dev.t3.title")
    NessieMessageRow(author, session.copy.date(at), avatar = { NessieAvatar(author) },
        note = meta.ifBlank { null }, content = { SelectionContainer { CardText(text) } })
}
