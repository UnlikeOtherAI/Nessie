package works.nessie.chat

import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

internal const val DEV_API = "/api/v1/executors/dev"
internal fun PageSession.dev(key: String, vararg args: Pair<String, Any?>) = copy.text("Dev", key, *args)
internal fun PageSession.devWord(group: String, value: String): String {
    if (value.isBlank()) return ""
    val key = "$group.$value"
    return dev(key).takeUnless { it == key }.orEmpty()
}
internal fun devDetails(vararg parts: String) = parts.filter(String::isNotBlank).joinToString(" · ")
internal fun devTicketPath(id: String) = "/dev/work/${segment(id)}"
internal fun devMachinePath(id: String) = "/dev/computers/${segment(id)}?view=availability"

@Composable
internal fun DevPage(session: PageSession, menu: DevOpenWork?) {
    val parts = session.uri.pathSegments
    val view = session.uri.getQueryParameter("view")
    val keys = session.uri.queryParameterNames
    if (parts.firstOrNull() != "dev") return
    key(session.route.owner, session.route.address) {
        when {
            parts.size == 1 && menu == null -> ReturningMenu(session, "dev", devOpenWork(session))
            parts.size == 1 || parts == listOf("dev", "work") -> DevWork(session, view, menu)
            parts == listOf("dev", "failing-ci") -> DevCI(session)
            parts == listOf("dev", "builderella") -> DevFleets(session, session.uri.getQueryParameter("fleet"))
            parts == listOf("dev", "deeptest") -> DevDeepTest(session, false)
            parts == listOf("dev", "deeptest", "agreement") -> DevDeepTest(session, true)
            parts == listOf("dev", "model-preferences") -> DevModels(session)
            parts.size == 3 && parts[1] == "builds" -> DevBuilds(session, parts[2])
            parts == listOf("dev", "machines") && view == "builds" -> DevBuilds(session, null)
            parts == listOf("dev", "machines") && view == "monitor" -> DevMonitor(session, null)
            parts.size == 3 && parts[1] == "work" && keys.isEmpty() -> DevTicket(session, parts[2])
            parts.size == 5 && parts[1] == "work" && parts[3] == "sessions" && keys.isEmpty() ->
                DevLog(session, parts[4])
            parts == listOf("dev", "machines") && keys.all { it == "view" } && view in setOf(null, "capacity") ->
                DevMachines(session)
            parts.size == 3 && parts[1] == "computers" && keys == setOf("view") && view == "availability" ->
                DevMachine(session, parts[2])
            parts.size == 3 && parts[1] == "computers" -> DevMonitor(session, parts[2])
            parts.size == 4 && parts[1] == "t3" && keys.isEmpty() -> DevT3(session, parts[2], parts[3])
            parts.size == 3 -> ComputerSessionViewer(session, parts[1], parts[2])
        }
    }
}

@Composable
internal fun ComputerSessionViewer(session: PageSession, machine: String, identifier: String) {
    if (session.uri.getQueryParameter("source") == "local-t3") DevT3(session, machine, identifier)
    else DevComputerSession(session, machine, identifier)
}

@Composable
internal fun DevScreen(
    session: PageSession, title: String, actions: PageActions,
    bottomBar: (@Composable () -> Unit)? = null, content: @Composable () -> Unit,
) {
    NessieScreen(topBar = {
        NessieTopBar(title = title, leading = NessieBarLeading.Back { session.emit("back") })
    }, onRefresh = { actions.refresh() }, bottomBar = bottomBar) {
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        content()
    }
}

@Composable
internal fun devRead(
    session: PageSession, path: String, actions: PageActions, interval: (JSONObject) -> Long? = { null },
): Read<JSONObject> {
    val read = devSnapshotRead(session, path, actions.version) {
        session.get(path)
    }
    val pause = if (read.failed) 5_000L else read.value?.let(interval)
    LaunchedEffect(path, actions.version, pause, read.loading) {
        if (pause != null && !read.loading) {
            delay(pause)
            if (session.active()) actions.refresh()
        }
    }
    return read
}

@Composable
internal fun DevReadResult(
    session: PageSession, read: Read<JSONObject>, actions: PageActions, errorKey: String,
    content: @Composable (JSONObject) -> Unit,
) {
    if (read.failed) NessieErrorState(session.dev(errorKey), onRetry = actions::refresh,
        layout = NessieStateLayout.Inline)
    if (read.loading && read.value == null) NessieSpinner(label = session.copy("Loading…"))
    read.value?.let { content(it) }
}

@Composable
internal fun DevChoice(
    label: String, value: String, choices: List<Pair<String, String>>, enabled: Boolean,
    onChoose: (String) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    val selected = choices.firstOrNull { it.first == value }?.second.orEmpty()
    NessieListRow(title = label, subtitle = selected, accessory = if (enabled) NessieRowAccessory.Chevron else null,
        onClick = if (enabled) ({ expanded = true }) else null)
    if (expanded && enabled) {
        choices.forEach { (key, title) ->
            NessieChoiceRow(title, isSelected = key == value, onClick = { expanded = false; onChoose(key) })
        }
    }
}

/** Share one snapshot between the restored Dev menu and the tablet Work pane. */
internal class DevOpenWork(val actions: PageActions, val read: Read<JSONObject>)

@Composable
internal fun devOpenWork(session: PageSession): DevOpenWork {
    val actions = rememberActions()
    val read = devRead(session, "$DEV_API/work?view=open", actions)
    RefreshVisiblePage(session, read.loading, 10_000L, actions::refresh)
    return DevOpenWork(actions, read)
}

@Composable
internal fun DevResumeRows(session: PageSession, work: DevOpenWork, path: String) {
    DevReadResult(session, work.read, work.actions, "work.loadError") { data ->
        val (waiting, active) = data.rows("items").filter { segment(it.text("taskId")).isNotBlank() }
            .partition { it.text("stage") == "needs_you" }
        for ((label, tickets) in listOf(session.dev("workStage.needs_you") to waiting, session.copy("Tickets") to active)) {
            if (tickets.isEmpty()) continue
            NessieSection(title = label) {
                tickets.forEach { item ->
                    val id = item.text("taskId")
                    val address = devTicketPath(id)
                    val ticketKey = item.text("key").takeUnless { it == id }.orEmpty()
                    val reason = session.devWord("stageReason", item.text("stageReason"))
                        .ifBlank { session.devWord("workStage", item.text("stage")) }
                    NessieListRow(title = item.text("title"), subtitle = devDetails(ticketKey, reason),
                        titleLines = 3, subtitleLines = Int.MAX_VALUE,
                        isSelected = path == address || path.startsWith("$address/"),
                        accessory = NessieRowAccessory.Chevron, onClick = { session.open(address) })
                }
            }
        }
    }
    DevCatalog(session, work.actions, inMenu = true)
}

@Composable
private fun DevWork(session: PageSession, view: String?, menu: DevOpenWork?) {
    val chosen = view ?: "open"
    val open = if (chosen == "open") menu ?: devOpenWork(session) else null
    val actions = open?.actions ?: rememberActions()
    val read = open?.read ?: devRead(session, "$DEV_API/work?view=$chosen", actions)
    DevScreen(session, session.dev("work.title"), actions) {
        NessieButtonRow {
            listOf("open", "done").forEach { choice ->
                NessieButton(session.dev("work.view.$choice"), onClick = {
                    if (choice != chosen) session.open("/dev/work?view=$choice")
                },
                    variant = if (chosen == choice) NessieButtonVariant.Primary else NessieButtonVariant.Secondary)
            }
        }
        DevReadResult(session, read, actions, "work.loadError") { data ->
            val rows = data.rows("items")
            NessieSection {
                if (rows.isEmpty()) NessieText(session.dev("work.empty.$chosen"))
                rows.forEach { ticket ->
                    val id = ticket.text("taskId")
                    NessieListRow(title = ticket.text("title"), subtitle = devDetails(
                        ticket.obj("project").text("name"), ticket.obj("agent").text("name"),
                        session.devWord("stageReason", ticket.text("stageReason")),
                    ), meta = session.devWord("workStage", ticket.text("stage")),
                        accessory = NessieRowAccessory.Chevron, onClick = { session.open(devTicketPath(id)) })
                }
            }
        }
        if (chosen == "open" && menu == null) DevCatalog(session, actions)
    }
}

@Composable
internal fun DevLog(session: PageSession, id: String) {
    val actions = rememberActions()
    val path = "$DEV_API/sessions/${segment(id)}/log"
    val read = devRead(session, path, actions) {
        if (it.obj("session").text("state") in setOf("working", "starting", "waiting")) 4_000L else null
    }
    val context = androidx.compose.ui.platform.LocalContext.current
    val item = read.value?.obj("session")
    var older by remember(id) { mutableStateOf(emptyList<JSONObject>()) }
    var earlier by remember(id) { mutableStateOf<String?>(null) }
    DevScreen(session, item?.text("title")?.ifBlank { null } ?: session.dev("log.title"), actions) {
        DevReadResult(session, read, actions, "log.loadError") { data ->
            if (item != null) {
                NessieText(devDetails(session.devSessionStatus(item), session.devWord("sessionRole", item.text("role")),
                    item.obj("machine").text("label"), item.text("model")))
                CardLink(session, session.dev("ticket.openInT3"),
                    item.text("openUrl").takeIf { it.startsWith("https://") }.orEmpty())
            }
            NessieNotice(session.dev("log.readOnly"))
            val cursor = earlier ?: data.text("olderCursor")
            if (cursor.isNotEmpty()) NessieButton(session.dev("log.earlier"), enabled = actions.busy == null,
                onClick = {
                    actions.submit(cursor, session.dev("log.loadError")) {
                        val result = DevSnapshots.earlierLog(context, session, path, cursor)
                        older = result.rows("entries") + older
                        earlier = result.text("olderCursor")
                    }
                })
            val entries = (older + data.rows("entries")).associateBy { it.id.ifBlank { it.toString() } }.values
            if (entries.isEmpty()) NessieText(session.dev("log.empty"))
            entries.forEach { entry -> key(entry.id.ifBlank { entry.toString() }) { DevLogRow(session, entry) } }
        }
    }
}

@Composable
private fun DevLogRow(session: PageSession, entry: JSONObject) {
    val tool = entry.obj("tool")
    val kind = entry.text("kind")
    val date = session.copy.date(entry.text("at"))
    if (kind == "status") {
        NessieText(devDetails(date, entry.text("text")), role = NessieTextRole.Caption)
        return
    }
    NessieCard {
        NessieCardHeader(tool.text("name").ifBlank { session.devWord("log.kind", kind) },
            eyebrow = devDetails(date, if (entry.optBoolean("truncated")) session.dev("log.shortened") else ""),
            status = session.devWord("log.tool", tool.text("status")).ifBlank { null },
            tone = when (tool.text("status")) {
                "failed" -> NessieTone.Danger
                "succeeded" -> NessieTone.Success
                else -> NessieTone.Info
            })
        SelectionContainer { CardText(entry.text("text")) }
        val output = tool.text("output")
        var expanded by remember { mutableStateOf(false) }
        if (output.isNotBlank()) {
            NessieDisclosure(session.dev("log.output"), expanded, { expanded = it }) {
                SelectionContainer { NessieText(output, role = NessieTextRole.Mono) }
            }
        }
    }
}
