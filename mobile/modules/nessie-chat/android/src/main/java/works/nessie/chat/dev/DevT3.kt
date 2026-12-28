package works.nessie.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.compositeOver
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
    DevSession(session, machine, thread, path, store)
}

@Composable
private fun DevSession(
    session: PageSession, machine: String, thread: String, path: String, store: ClientDraftStore,
) {
    val actions = rememberActions()
    val snapshot = devSnapshotRead(session, path, actions.version) { session.get(path) }
    var withdrawn by remember(session.route.owner, path) { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(snapshot) {
        if (!snapshot.loading && !snapshot.failed && snapshot.value !== withdrawn) withdrawn = null
    }
    val read = if (withdrawn != null) Read<JSONObject>(loading = snapshot.loading, failed = true, accessLost = true) else snapshot
    val live = read.value
    val interval = when {
        read.failed -> 5_000L
        live?.rows("runs").orEmpty().any {
            it.text("status") in setOf("preparing", "running", "starting", "queued", "waiting")
        } -> 3_500L
        else -> 30_000L
    }
    RefreshVisiblePage(session, read.loading || actions.busy != null, interval, actions::refresh)
    var earlierDetail by remember(session.route.owner, path, read.value) { mutableStateOf<JSONObject?>(null) }
    val detail = if (read.accessLost || live == null) null else earlierDetail ?: live
    val current = detail?.obj("session")
    val run = live?.rows("runs")?.lastOrNull {
        it.text("status") in setOf("preparing", "starting", "running", "waiting")
    }?.id?.takeIf { it.isNotBlank() }
    val context = androidx.compose.ui.platform.LocalContext.current
    fun withdraw(failure: PageFailure) {
        withdrawn = snapshot.value
        DevSnapshots.withdraw(context, session, path, failure)
        actions.refresh()
    }
    val title = detail?.obj("thread")?.text("title")?.ifBlank { null }
        ?: current?.text("title")?.ifBlank { null } ?: session.dev("t3Session.defaultTitle")
    val ownerLocal = live?.optBoolean("bridgeReady") == true
    val currentRead = live != null && !read.failed && !read.accessLost &&
        !live.optBoolean("restored") && live.text("bridgeError").isBlank()
    val canSend = currentRead && live?.optBoolean("canSend") == true
    val activeRun = run.takeIf { ownerLocal && canSend }
    val defaultMode = when {
        activeRun != null -> "steer"
        ownerLocal -> "start"
        else -> ""
    }
    val launching = detail?.obj("launchingAgent")?.text("name").orEmpty()
    var sent by remember(path, read.accessLost, live?.text("environmentId")) { mutableStateOf(emptyList<DevSteer>()) }
    val providers = detail?.rows("providers").orEmpty().flatMap { row ->
        val provider = row.text("provider")
        row.cardStrings("models").filter(String::isNotBlank).ifEmpty { listOf("") }.map { provider to it }
    }.filter { it.first.isNotBlank() }
    val model = detail?.obj("thread")?.obj("modelSelection")
    val initial = current?.let { model?.text("instanceId").orEmpty().ifEmpty { it.text("provider") } to
        model?.text("model").orEmpty().ifEmpty { it.text("model") } }
    NessieScreen(scrolls = false, topBar = {
        PageTopBar(title = title, leading = NessieBarLeading.Back { session.emit("back") })
    }, bottomBar = {
        RestoredClientRequest(session, store) { saved ->
            var draft by remember { mutableStateOf(saved?.text("message").orEmpty()) }
            var selection by remember { mutableStateOf(saved?.let { it.text("provider") to it.text("model") }) }
            var attempt by remember { mutableStateOf(saved) }
            val chosen = selection?.takeIf { it in providers } ?: initial?.takeIf {
                it.first.isNotBlank() && (providers.isEmpty() || it in providers)
            } ?: providers.firstOrNull() ?: if (canSend) "" to "" else null
            val enabled = canSend && !read.loading && actions.busy == null && (chosen != null || attempt != null)
            fun discardAttempt() {
                if (attempt == null) return
                attempt = null
                store.enqueueEdit(JSONObject())
            }
            fun send(mode: String) {
                val choice = chosen ?: ("" to "")
                val text = draft.trim()
                if (!enabled || text.isEmpty() || text.length > 32_000) return
                val target = if (mode == "steer") activeRun.orEmpty() else ""
                val payload = attempt ?: cardJson("message" to text, "clientActionId" to UUID.randomUUID().toString()).apply {
                    if (mode.isNotBlank()) put("mode", mode)
                    if (target.isNotBlank()) put("targetRunId", target)
                    if (choice.first.isNotBlank()) put("provider", choice.first)
                    if (choice.second.isNotBlank()) put("model", choice.second)
                }
                val actionId = payload.text("clientActionId")
                attempt = payload
                actions.submit("send", session.copy("dev.t3.sendError")) {
                    store.save(payload)
                    try {
                        val result = session.post("$path/send", payload)
                        if (!result.optBoolean("delivered")) throw PageFailure("STEER_NOT_DELIVERED")
                        store.clear()
                        sent = sent + DevSteer("nessie-$actionId", text, result.text("steeredAt"),
                            (payload.text("targetRunId").isNotEmpty() || payload.optBoolean("steer")),
                            result.optInt("notifiedAgents") > 0)
                        draft = ""
                        attempt = null
                    } finally {
                        actions.refresh()
                    }
                }
            }
            if (detail == null) return@RestoredClientRequest
            NessieBottomBar {
                if (launching.isNotBlank()) NessieText(session.dev("t3Session.steering.managedBy", "agent" to launching),
                    role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
                if (!canSend) {
                    if (!read.failed && detail.text("bridgeError").isBlank()) {
                        NessieNotice(session.dev(if (ownerLocal) "t3Session.ticketPlaceholder" else "t3Session.readOnlyPlaceholder"))
                    }
                    return@NessieBottomBar
                }
                val stop = activeRun?.let { id ->
                    NessieBarAction(NessieIconName.Stop, session.copy("Stop")) {
                        if (!read.loading && actions.busy == null) {
                            actions.submit("stop", session.dev("t3Session.errors.interruptFailed")) {
                                val result = session.post("$path/interrupt", cardJson("runId" to id))
                                if (!result.optBoolean("interrupted")) throw PageFailure("NOT_INTERRUPTED")
                                actions.refresh()
                            }
                        }
                    }
                }
                val sendable = enabled && draft.isNotBlank() && draft.trim().length <= 32_000
                if (attempt != null) {
                    NessieButton(session.dev("chat.retry"), enabled = sendable, size = NessieButtonSize.Compact,
                        onClick = { send(defaultMode) })
                }
                val queue = if (stop != null && draft.isNotBlank() && attempt == null) {
                    NessieBarAction(NessieIconName.Clock, session.dev("t3Session.queue"), enabled = sendable) {
                        send("queue")
                    }
                } else null
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
                    // The provider and the field share one surface. Flatten the translucent fill once.
                    val palette = NessieTheme.palette
                    val raised = palette.surfaceRaised.compositeOver(palette.surface)
                    CompositionLocalProvider(LocalNessiePalette provides palette.copy(surfaceRaised = raised)) {
                        Row(Modifier.weight(1f).background(raised,
                            RoundedCornerShape(NessieRadius.xxl)), verticalAlignment = Alignment.Bottom) {
                            if (attempt == null && providers.isNotEmpty() && chosen != null) {
                                val options = providers.map { value ->
                                    val label = detail.rows("providers").firstOrNull { it.text("provider") == value.first }
                                        ?.text("label").orEmpty()
                                    LeadingOption(value, t3ProviderName(value.first, label), t3ProviderLeading(value.first),
                                        value.second.ifBlank { null })
                                }
                                Spacer(Modifier.width(NessieSpace.s8))
                                LeadingPicker(session.dev("t3Session.chooseProvider"), chosen, options,
                                    enabled = actions.busy == null, compact = true) { selection = it }
                            }
                            NessieComposer(draft, { value ->
                                if (actions.busy == null) {
                                    if (value.trim() != attempt?.text("message")) discardAttempt()
                                    draft = value
                                }
                            },
                                session.dev(if (activeRun == null) "t3Session.askAnything" else "t3Session.steerPlaceholder"),
                                modifier = Modifier.weight(1f), canSend = sendable && attempt == null, leading = queue,
                                isBusy = actions.busy != null, onSend = { if (attempt == null) send(defaultMode) })
                        }
                    }
                    if (stop != null) NessieButton(stop.label, stop.onClick,
                        variant = NessieButtonVariant.Tinted, size = NessieButtonSize.Compact, destructive = true,
                        enabled = !read.loading && actions.busy == null)
                }
            }
        }
    }) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        val effectiveRead = read.copy(value = detail)
        live?.takeIf { !read.accessLost && it.text("bridgeError").isNotBlank() }?.let {
            NessieNotice(session.dev(devBridgeReason(it.text("bridgeErrorCode"))))
        }
        DevReadResult(session, effectiveRead, actions, "log.loadError") { data ->
            DevT3Header(session, machine, thread, path, title, data, actions, currentRead)
            val environment = data.text("environmentId")
            val cursor = if (currentRead && data.optBoolean("hasMoreHistory")) data.text("historyCursor") else ""
            val earlier = {
                actions.submit("history", session.dev("log.loadError")) {
                    try {
                        val updated = DevSnapshots.earlier(context, session, path, cursor, environment)
                        if (updated != null) earlierDetail = updated else actions.refresh()
                    } catch (failure: PageFailure) {
                        if (failure.accessLost) withdraw(failure)
                        throw failure
                    }
                }
            }
            val messages = data.rows("messages")
            val pending = sent.filter { local ->
                messages.none { it.id == local.id }
            }
            var extras by remember(environment, path) { mutableStateOf(data.obj("expandedItems")) }
            val items = devExpandedRows(data, extras)
            val requests = if (canSend && ownerLocal) live?.rows("runtimeRequests").orEmpty()
                .filter { it.text("status") == "pending" }.map { it.id }.toSet() else emptySet()
            val received = items.map { it.obj("item").text("messageId") }.toSet()
            key(path, environment) {
                DevT3History(session.copy, cursor, actions, earlier) {
                    items(pending.filterNot { it.id in received }.asReversed(), key = { "sent:" + it.id }) { entry ->
                        DevT3Message(session, entry.text, entry.at, true, devDetails(
                            if (entry.steered) session.copy("dev.t3.steer") else "",
                            if (entry.notified && launching.isNotEmpty()) session.copy("dev.t3.notified", launching) else ""))
                    }
                    if (items.isNotEmpty()) items(items.asReversed(), key = ::devItemKey) { row ->
                        DevT3Item(session, path, row, requests, actions, extras.obj(devItemKey(row))) { cursor ->
                            actions.submit("expand", session.dev("detail.historyFailed")) {
                                try {
                                    val result = DevSnapshots.expand(context, session, path, environment, row, cursor)
                                    extras = devExpand(extras, row, cursor, result)
                                } catch (failure: PageFailure) {
                                    if (failure.accessLost && (failure.code != "HTTP_404" || cursor.isNotEmpty())) {
                                        withdraw(failure)
                                    }
                                    throw failure
                                }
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
                }
            }
        }
    }
}

/** Always in reach, even at the end of a long history. The inspector never resizes the transcript. */
@Composable
private fun DevT3Header(
    session: PageSession, machine: String, thread: String, path: String, title: String,
    data: JSONObject, actions: PageActions, currentRead: Boolean,
) {
    val item = data.obj("session")
    val label = data.text("machineLabel")
    val environment = data.text("environmentId")
    var drawer by remember(path, environment, currentRead) { mutableStateOf("") }
    Row(Modifier.fillMaxWidth().padding(start = NessieSpace.s16, end = NessieSpace.s4),
        verticalAlignment = Alignment.CenterVertically) {
        val status = devStanding(session, item).ifBlank { if (currentRead) devT3Status(session, item) else "" }
        NessieText(devDetails(status, item.text("projectTitle"), label), Modifier.weight(1f),
            role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted, maxLines = 2)
        listOf("terminal" to NessieIconName.Terminal, "branches" to NessieIconName.Merge,
            "workspace" to NessieIconName.Folder).forEach { (name, icon) ->
            NessieIconButton(icon, session.dev("t3Session.drawers.$name"), { drawer = name },
                enabled = currentRead && actions.busy == null)
        }
        if (item.optBoolean("canOrganize") && currentRead) {
            DevOrganizeMenu(session, DevOrganizeSubject.thread(machine, item, label, title), actions,
                moved = actions::refresh)
        }
    }
    if (drawer.isBlank()) return
    NessieSheet(session.dev("t3Session.drawers.$drawer"), true, { drawer = "" }) {
        val workspace = data.obj("thread").text("worktreePath")
        val diff = drawer == "branches"
        if (drawer == "terminal") {
            NessieText(session.dev("t3Session.drawers.computerSession", "machine" to label, "id" to thread))
            NessieButton(session.dev("t3Session.drawers.openComputer"), {
                drawer = ""
                session.open("/dev/computers/${segment(machine)}?view=sessions")
            })
        } else {
            if (diff) {
                NessieText(item.text("branch").ifEmpty { session.dev("t3Session.drawers.defaultBranch") })
                val count = item.optInt("pullRequestCount")
                if (count > 0) NessieText(session.devCount("t3Session.drawers.prCount", count))
            } else NessieText(workspace.ifEmpty { item.text("projectTitle") }, selectable = true)
            if (data.optBoolean("bridgeReady") && currentRead &&
                (diff || workspace.isNotBlank())) {
                DevInspect(session, path, diff, actions)
                actions.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
            }
        }
        if (environment.isNotBlank()) {
            val id = segment(thread).replace(".", "%2E")
            CardLink(session, session.dev("ticket.openInT3"), "https://app.t3.codes/threads/${segment(environment)}/$id")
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
        canSend && agent.isNotEmpty() ->
            session.dev("t3Session.steering.connectedWithAgent", machine, "agent" to agent)
        canSend -> session.dev("t3Session.steering.connected", machine)
        data.optBoolean("bridgeReady") -> session.dev("t3Session.ticketPlaceholder")
        else -> session.dev("t3Session.steering.readOnlyInfo", machine)
    }
}
