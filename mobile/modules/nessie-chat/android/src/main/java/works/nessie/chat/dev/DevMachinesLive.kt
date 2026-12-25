package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import org.json.JSONObject
import works.nessie.ui.*

/** Which kinds of session Dev lists here. Everything stays off until the server says otherwise. */
@Composable
private fun devOtherSessions(session: PageSession): Boolean {
    val path = "$DEV_API/features"
    return devSnapshotRead(session, path, 0) { session.get(path) }.value?.optBoolean("otherSessions") == true
}

/** The coding sessions of one computer or of every one. T3 Code's are the list; what Codex, Claude and
 * terminals reported, and starting one of those, only come with the `other_coding_sessions` flag. */
@Composable
internal fun DevCatalog(session: PageSession, actions: PageActions, machine: String? = null, inMenu: Boolean = false) {
    val others = devOtherSessions(session)
    if (others && machine != null) DevStart(session, machine)
    if (inMenu) DevT3Section(session, actions)
    if (others) DevReportedSessions(session, actions, machine, withT3 = !inMenu)
    else if (!inMenu) {
        NessieSectionHeader(session.dev("nav.t3Sessions"))
        DevT3Sessions(session, machine, actions)
    }
}

/** The menu's one section of sessions. It starts folded, and stays the way the reader leaves it. */
@Composable
private fun DevT3Section(session: PageSession, actions: PageActions) {
    val context = LocalContext.current
    val preferences = remember { context.getSharedPreferences("dev-menu", 0) }
    var expanded by remember { mutableStateOf(preferences.getBoolean("t3-sessions", false)) }
    val lists = devT3Lists(session, null, actions)
    val open = devT3Threads(lists.value).count { it.open }
    NessieSectionHeader(session.dev("nav.t3Sessions"), count = open.takeIf { it > 0 }, isExpanded = expanded, onToggle = {
        expanded = it
        preferences.edit().putBoolean("t3-sessions", it).apply()
    })
    if (expanded) DevT3Rows(session, lists, actions)
}

@Composable
private fun DevReportedSessions(session: PageSession, actions: PageActions, machine: String?, withT3: Boolean) {
    var source by remember(machine, session.route.address) { mutableStateOf(session.uri.getQueryParameter("source")
        ?.takeIf { it in setOf("all", "codex", "claude", "t3") } ?: "all") }
    DevChoice(session.dev("executors.catalog.source"), source, listOf("all", "t3", "codex", "claude")
        .map { it to session.dev("executors.catalog.sources.$it") }, true) { next ->
        if (session.uri.path == "/admin/computers/sessions") {
            if (next != source) session.open(if (next == "all") "/admin/computers/sessions"
                else "/admin/computers/sessions?source=$next")
        } else source = next
    }
    if (withT3 && source in setOf("all", "t3")) DevT3Sessions(session, machine, actions)
    if (source == "t3") return
    fun address(provider: String = "", cursor: String = "") =
        cardQuery("/api/v1/executors/executor-sessions/catalog", "source" to source, "limit" to "100",
            "executorId" to machine.orEmpty(), "pageSource" to provider, "cursor" to cursor)
    val read = devRead(session, address(), actions)
    DevReadResult(session, read, actions, "work.loadError") { data ->
        data.rows("sections").filter { it.text("availability") == "reported" && it.rows("rows").isNotEmpty() }
            .forEach { section ->
                val provider = section.text("source")
                key(machine, source, provider) {
                    val pages = remember { mutableStateListOf<String>() }
                    NessieSection(title = session.devWord("executors.catalog.sources", provider)) {
                        val seen = mutableSetOf<String>()
                        @Composable fun page(rows: JSONObject, index: Int) {
                            for (row in rows.rows("rows")) {
                                val computer = segment(row.text("executorId"))
                                val identifier = segment(row.text("sessionId"))
                                val target = if (session.uri.pathSegments.firstOrNull() == "admin")
                                    "/admin/computers/$computer/sessions/$identifier" else "/dev/$computer/$identifier"
                                val path = "$target?source=${segment(provider)}"
                                if (!seen.add(path)) continue
                                NessieListRow(row.text("title"), subtitle = devDetails(row.text("executorLabel"), row.text("model")),
                                    meta = session.copy.date(row.text("updatedAt")), accessory = NessieRowAccessory.Chevron,
                                    onClick = { session.open(path) })
                            }
                            val cursor = rows.text("nextCursor")
                            if (cursor.isNotBlank() && index == pages.size && cursor !in pages) {
                                NessieButton(session.dev("executors.catalog.more"), onClick = { pages.add(cursor) })
                            }
                        }
                        page(section, 0)
                        pages.forEachIndexed { index, cursor ->
                            val extra = devRead(session, address(provider, cursor), actions)
                            DevReadResult(session, extra, actions, "work.loadError") { more ->
                                more.rows("sections").find { it.text("source") == provider }?.let { page(it, index + 1) }
                            }
                        }
                    }
                }
            }
    }
}

@Composable
private fun DevMachineTabs(session: PageSession, machine: String?, view: String) {
    val choices = if (machine == null) listOf("capacity" to session.dev("machines.view.capacity"),
        "builds" to session.dev("machines.columns.builds")) else listOf(
        "sessions" to session.dev("native.machine.sessions"), "availability" to session.dev("availability.tab"))
    DevChoice(session.dev("machines.views"), view, choices + ("monitor" to session.dev("machines.view.monitor")), true) {
        if (it != view) session.open(if (machine == null) "/dev/machines?view=$it" else "/dev/computers/${segment(machine)}?view=$it")
    }
}

@Composable
internal fun DevMonitor(session: PageSession, machine: String?) {
    val actions = rememberActions()
    val view = session.uri.getQueryParameter("view") ?: "monitor"
    val context = LocalContext.current
    LaunchedEffect(session.route.owner, machine, view) {
        if (machine != null && view != "sessions") {
            DevSnapshots.prefetch(context, session, this, "/api/v1/executors/${segment(machine)}/monitor")
        }
    }
    DevScreen(session, session.dev(if (view == "sessions") "native.machine.sessions" else "machines.view.monitor"), actions) {
        DevMachineTabs(session, machine, view)
        if (view == "sessions" && machine != null) {
            DevCatalog(session, actions, machine)
            RefreshVisiblePage(session, false, 10_000L, actions::refresh)
        } else {
            val read = devRead(session, "$DEV_API/machines", actions) { 5_000L }
            DevReadResult(session, read, actions, "machines.loadError") { data ->
                val rows = data.rows("machines").filter { machine == null || it.id == machine }
                if (rows.isEmpty()) NessieNotice(session.dev("monitor.notFound"))
                rows.forEach { row -> key(row.id) {
                    NessieCard {
                        val id = segment(row.id)
                        NessieListRow(row.text("label"), subtitle = devMachineLoad(session, row),
                            accessory = NessieRowAccessory.Chevron, onClick = { session.open("/dev/computers/$id?view=sessions") })
                        val detail = devRead(session, "/api/v1/executors/$id/monitor", actions)
                        DevReadResult(session, detail, actions, "monitor.unavailable") {
                            if (it.isNull("snapshot")) NessieNotice(session.dev("monitor.unavailable"))
                            else DevReadings(session, it.obj("snapshot"))
                        }
                    }
                } }
            }
        }
    }
}

@Composable
private fun DevReadings(session: PageSession, data: JSONObject) {
    NessieListRow(data.text("processor"), subtitle = devMachineLoad(session, cardJson("load" to data)))
    if (!data.isNull("gpu")) NessieListRow(session.dev("monitor.gpu"), meta = "${data.optInt("gpu")}%")
    val disk = data.optDouble("diskTotalBytes")
    if (disk > 0) NessieListRow(session.dev("monitor.disk"), meta = "${(100 * data.optDouble("diskUsedBytes") / disk).toInt()}%")
    data.rows("subscriptions").forEach { account ->
        NessieListRow(devDetails(account.text("provider"), account.text("plan")), subtitle = account.text("account"))
        account.rows("windows").forEach { window ->
            NessieListRow(window.text("kind"), subtitle = session.copy.date(window.text("resetsAt")),
                meta = "${window.optInt("remainingPercent")}%")
        }
    }
    data.rows("processes").forEach { NessieListRow(it.text("name"), meta = "${it.optInt("cpu")}%") }
}

@Composable
internal fun DevBuilds(session: PageSession, id: String?) {
    val actions = rememberActions()
    val path = "$DEV_API/builds" + (id?.let { "/${segment(it)}" } ?: "")
    val read = devRead(session, path, actions) { 5_000L }
    var confirming by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf("") }
    DevScreen(session, session.dev("machines.columns.builds"), actions) {
        if (id == null) DevMachineTabs(session, null, "builds")
        if (result.isNotBlank()) NessieNotice(session.devWord("build.result", result))
        DevReadResult(session, read, actions, "machines.loadError") { data ->
            if (data.text("status") != "live") NessieNotice(session.devWord("build", data.text("status")))
            else if (data.rows("jobs").isEmpty()) NessieNotice(session.dev("build.empty"))
            data.rows("jobs").filter { id == null || it.id == id }.forEach { job ->
                NessieCard {
                    NessieListRow(job.text("name"), subtitle = devDetails(job.text("project"), session.devWord("build.phase", job.text("phase"))),
                        meta = session.devWord("build.sign", job.text("sign")),
                        accessory = if (id == null) NessieRowAccessory.Chevron else null,
                        onClick = if (id != null) null else ({ session.open("/dev/builds/${segment(job.id)}") }))
                    if (id != null) {
                        job.rows("steps").forEach { NessieListRow(it.text("name"), meta = session.devWord("build.stepState", it.text("status"))) }
                        if (!job.isNull("stop") && !read.failed) {
                            val shared = job.optBoolean("subscription")
                            if (confirming) {
                                NessieNotice(session.dev(when {
                                    shared -> "build.shared"
                                    job.text("phase") == "queued" -> "build.queueLoss"
                                    else -> "build.loss"
                                }))
                                NessieButton(session.dev("build.keep"), onClick = { confirming = false })
                            }
                            NessieButton(session.dev(if (shared) "build.detach" else "build.stop"), enabled = actions.busy == null,
                                onClick = {
                                    if (!confirming) confirming = true
                                    else actions.submit("stop", session.dev("build.result.unconfirmed")) {
                                        confirming = false
                                        val proof = JSONObject(job.obj("stop").toString()).put("confirmed", true)
                                        result = session.post("$path/stop", proof).text("result")
                                        actions.refresh()
                                    }
                                })
                        }
                    }
                }
            }
            data.rows("workers").forEach { NessieListRow(it.text("label"), subtitle = session.devWord("build.worker", it.text("state"))) }
        }
    }
}
