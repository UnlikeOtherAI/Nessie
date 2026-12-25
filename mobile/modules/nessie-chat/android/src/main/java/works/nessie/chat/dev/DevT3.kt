package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*
import java.time.Instant
import java.util.UUID

/** A message this screen sent and has not read back yet. It is a steer only when a run was working. */
private data class DevSteer(
    val id: String, val text: String, val at: String, val steered: Boolean, val notified: Boolean,
)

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
    val read = devRead(session, path, actions) { value ->
        val live = setOf("preparing", "running", "starting", "queued", "waiting")
        if (value.rows("runs").any { it.text("status") in live }) 3_500L else 8_000L
    }
    var earlierDetail by remember(session.route.owner, path) { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(read.value) { if (read.value != null) earlierDetail = null }
    val detail = earlierDetail ?: read.value
    val current = detail?.obj("session")
    val run = detail?.rows("runs")?.lastOrNull {
        it.text("status") in setOf("preparing", "starting", "running", "waiting")
    }?.id?.takeIf { it.isNotBlank() }
    val context = androidx.compose.ui.platform.LocalContext.current
    val title = detail?.obj("thread")?.text("title")?.ifBlank { null }
        ?: current?.text("title")?.ifBlank { null } ?: session.dev("t3Session.defaultTitle")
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
        PageTopBar(title = title, leading = NessieBarLeading.Back { session.emit("back") })
    }, bottomBar = {
        if (detail != null) NessieCard {
            if (providers.isNotEmpty() && chosen != null) {
                val options = providers.map { value ->
                    val label = detail.rows("providers").firstOrNull { it.text("provider") == value.first }
                        ?.text("label").orEmpty()
                    LeadingOption(value, t3ProviderName(value.first, label), t3ProviderLeading(value.first),
                        value.second.ifBlank { null })
                }
                LeadingPicker(session.copy("dev.t3.provider"), chosen, options, canSend && actions.busy == null) {
                    selection = it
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
                session.dev("t3Session." + when {
                    canSend -> if (run == null) "askAnything" else "steerPlaceholder"
                    detail.optBoolean("bridgeReady") -> "ticketPlaceholder"
                    else -> "readOnlyPlaceholder"
                }),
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
                        payload.text("targetRunId").isNotEmpty(), result.optInt("notifiedAgents") > 0)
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
                        DevT3Message(session, entry.text, entry.at, true, devDetails(
                            if (entry.steered) session.copy("dev.t3.steer") else "",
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
                        if (message.text("kind") == "status") {
                            NessieText(message.text("text"), role = NessieTextRole.Caption)
                        } else DevT3Message(
                            session, message.text("text"), message.text("at"), message.text("kind") == "user", "")
                    }
                    if (items.isEmpty() && messages.isEmpty() && pending.isEmpty()) item {
                        NessieText(devEmptyThread(session, data, canSend, read.failed))
                    }
                    if (cursor.isNotBlank()) item(key = "history") {
                        NessieLoadMore(
                            if (actions.busy == "history") NessiePagingState.Loading else NessiePagingState.More,
                            earlier, title = session.copy("Earlier messages"),
                        )
                    }
                    item(key = "controls") {
                        Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
                            CardText(devDetails(item.text("projectTitle"),
                                session.dev("t3Session.drawers.onMachine", "machine" to label),
                                devStanding(session, item)))
                            if (item.optBoolean("canOrganize") && !read.failed) DevOrganizeMenu(
                                session, DevOrganizeSubject.thread(machine, item, label, title), actions,
                                moved = actions::refresh)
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
                                        CardText(data.obj("thread").text("worktreePath"))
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

/** Said only when the session is off the working shelves, as on the web. */
private fun devStanding(session: PageSession, row: JSONObject) = when {
    row.optBoolean("archived") || row.text("section") == "archived" -> session.dev("t3Organize.archived")
    devInstant(row.text("snoozedUntil"))?.isAfter(Instant.now()) == true -> session.dev("t3Session.shelves.snoozed")
    row.optBoolean("settled") || row.text("settledAt").isNotEmpty() -> session.dev("t3Organize.settled")
    else -> ""
}

/**
 * The catalogue key for why a computer's T3 Code could not be read, from the code the server sends with
 * its English sentence. A code with no words of its own, or no code, says the general one.
 */
internal fun devBridgeReason(code: String) = "native.bridge." + when (code) {
    "bridge_unavailable" -> "unavailable"
    "t3_offline" -> "offline"
    "disabled" -> "disabled"
    "bridge_timeout" -> "timeout"
    "bridge_busy" -> "busy"
    "bridge_disconnected" -> "changed"
    "not_found" -> "missing"
    else -> "failed"
}

/** What an empty conversation says: why the computer cannot be read, else what may be done here. */
private fun devEmptyThread(session: PageSession, data: JSONObject, canSend: Boolean, failed: Boolean): String {
    val machine = "machine" to data.text("machineLabel")
    val agent = data.obj("launchingAgent").text("name")
    return when {
        failed -> session.dev("detail.historyFailed")
        data.text("bridgeError").isNotEmpty() -> session.dev(devBridgeReason(data.text("bridgeErrorCode")))
        canSend && agent.isNotEmpty() ->
            session.dev("t3Session.steering.connectedWithAgent", machine, "agent" to agent)
        canSend -> session.dev("t3Session.steering.connected", machine)
        data.optBoolean("bridgeReady") -> session.dev("t3Session.ticketPlaceholder")
        else -> session.dev("t3Session.steering.readOnlyInfo", machine)
    }
}
