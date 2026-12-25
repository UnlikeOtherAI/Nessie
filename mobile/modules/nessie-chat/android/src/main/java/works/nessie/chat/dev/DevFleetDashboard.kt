package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private const val FLEETS = "$DEV_API/builderella"
internal fun PageSession.fleet(key: String) = dev("native.fleet." + key)

@Composable
internal fun DevFleets(session: PageSession, selected: String?) {
    val actions = rememberActions()
    val read = devSnapshotRead(session, FLEETS, actions.version) { session.page(FLEETS) }
    LaunchedEffect(read.loading, actions.version) {
        if (!read.loading) {
            delay(10_000)
            if (session.active()) actions.refresh()
        }
    }
    DevScreen(session, session.dev("builderella.title"), actions) {
        DevReadResult(session, read, actions, "machines.loadError") { data ->
            val groups = data.rows("data").groupBy { it.text("fleetId") }
            val live = !read.failed && !read.loading
            if (selected == null) {
                if (groups.isEmpty()) FleetIntro(session)
                groups.forEach { (id, rows) ->
                    NessieListRow(rows.joinToString(", ") { it.text("label") }, subtitle = id,
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { session.open(cardQuery("/dev/builderella", "fleet" to id)) })
                }
            } else {
                val host = groups[selected]?.firstOrNull()
                if (host == null) {
                    if (!read.loading) NessieNotice(session.fleet("unavailable"))
                } else {
                    key(selected, host.text("executorId"), host.text("publicKey")) {
                        var admitted by remember { mutableStateOf(false) }
                        LaunchedEffect(live, read.failed) {
                            if (live || read.failed) admitted = live
                        }
                        NessieListRow(host.text("label"), subtitle = selected)
                        if (admitted && !read.failed) FleetConnection(session, host, actions)
                    }
                }
            }
        }
    }
}

/** Dev before a build computer is connected: what Builderella does and where to connect one. */
@Composable
private fun FleetIntro(session: PageSession) {
    NessieCard {
        NessieCardHeader(session.dev("builderella.headline"))
        NessieText(session.dev("builderella.why"))
        NessieText(session.dev("builderella.how"))
        NessieSectionHeader(session.dev("builderella.connect"))
        NessieText(session.dev("builderella.setup"))
        CardLink(session, session.dev("machines.title"), "/dev/machines")
        CardLink(session, session.dev("builderella.repo"), "https://github.com/UnlikeOtherAI/builderella")
        CardLink(session, session.dev("common.helpRail.guide"), "https://nessie.works/docs/dev#builderella")
    }
}

private data class FleetView(val tab: String = "overview", val job: String? = null) {
    fun path(): String = when (tab) {
        "overview", "machines" -> "/fleet"
        "compatibility" -> "/fleet/compatibility"
        "services" -> "/environments"
        "jobs" -> "/jobs?limit=80"
        "queue" -> "/queue"
        "projects" -> "/projects"
        "job" -> "/jobs/$job"
        "logs" -> "/jobs/$job/logs?tail=true&limit_bytes=32768"
        "artifacts" -> "/jobs/$job/artifacts"
        else -> error("Unknown controller page")
    }
}

private class FleetAccount(
    val exchange: DevFleetExchange, val user: JSONObject, private val session: PageSession,
) {
    val manage get() = user.text("role") in setOf("developer", "admin")
    suspend fun call(path: String, method: String = "GET", body: JSONObject? = null): JSONObject {
        if (!session.active()) throw CancellationException()
        val data = exchange.send(path, method, body) { session.post("$FLEETS/exchange", it) }
        if (!session.active()) throw CancellationException()
        return data
    }
}

@Composable
private fun FleetConnection(session: PageSession, host: JSONObject, actions: PageActions) {
    var account by remember { mutableStateOf<FleetAccount?>(null) }
    var token by remember { mutableStateOf("") }
    var refused by remember { mutableStateOf(false) }
    val current = account
    if (current == null) {
        if (refused) NessieNotice(session.fleet("denied"))
        SecretOnScreen(token.isNotEmpty())
        NessieTextField(token, { token = it }, session.fleet("token"), isSecure = true, maxLength = 1024)
        NessieButton(session.fleet("connect"), enabled = token.isNotBlank() && actions.busy == null, onClick = {
            val exchange = DevFleetExchange(host, token.trim())
            token = ""
            refused = false
            actions.submit("connect", session.fleet("unavailable")) {
                try {
                    val user = exchange.send("/whoami") { session.post("$FLEETS/exchange", it) }
                    require(user.text("fleet_id") == host.text("fleetId") && user.text("principal_id").isNotEmpty())
                    if (session.active()) account = FleetAccount(exchange, user, session)
                } catch (_: DevFleetExchange.Denied) { refused = true }
            }
        })
    } else key(current) {
        NessieListRow(current.user.text("name"), subtitle = current.user.text("role"))
        NessieButton(session.fleet("disconnect"), onClick = {
            account = null
            actions.clearError()
        })
        FleetPanel(session, current, actions) { refused = true; account = null }
    }
}

@Composable
private fun FleetPanel(session: PageSession, account: FleetAccount, actions: PageActions, signOut: () -> Unit) {
    var view by remember { mutableStateOf(FleetView()) }
    var parent by remember { mutableStateOf("jobs") }
    val tabs = listOf("overview", "machines", "queue", "jobs", "services", "projects", "compatibility")
    val selected = view
    if (selected.job != null) {
        NessieButton(session.fleet("back"), onClick = {
            view = if (selected.tab == "job") FleetView(parent) else FleetView("job", selected.job)
        })
    } else DevChoice(session.fleet("view"), selected.tab, tabs.map { it to session.fleet(it) }, true) {
        view = FleetView(it)
    }
    val result = readPageWithPolicy(selected, actions.version, true) {
        try {
            val response = account.call(selected.path())
            if (selected.tab == "job") require(response.id == selected.job)
            if (selected.path() == "/fleet") require(response.text("fleet_id") == account.user.text("fleet_id"))
            response
        } catch (error: DevFleetExchange.Denied) {
            signOut()
            throw error
        }
    }
    DevReadResult(session, result, actions, "native.fleet.unavailable") { data ->
        key(selected) {
            FleetRows(session, selected, data, account, actions, !result.failed && actions.busy == null, signOut) {
                if (selected.job == null) parent = selected.tab
                view = it
            }
        }
    }
}

@Composable
private fun FleetRows(
    session: PageSession, view: FleetView, data: JSONObject, account: FleetAccount, actions: PageActions,
    live: Boolean, signOut: () -> Unit, select: (FleetView) -> Unit,
) {
    val rows = when (view.tab) {
        "overview", "machines" -> data.rows("machines")
        "logs", "queue" -> data.rows("entries")
        "compatibility" -> data.rows("jobs")
        "job" -> listOf(data)
        else -> data.rows("items")
    }
    if (view.tab == "overview") {
        NessieListRow(session.dev("build.phase.executing"), meta = data.optInt("running").toString(),
            onClick = { select(FleetView("jobs")) })
        NessieListRow(session.fleet("queue"), meta = data.optInt("queued").toString(),
            onClick = { select(FleetView("queue")) })
        NessieListRow(session.fleet("services"), meta = data.optInt("environments").toString(),
            onClick = { select(FleetView("services")) })
    }
    if (rows.isEmpty()) NessieNotice(session.fleet("empty"))
    rows.forEachIndexed { index, row ->
        key(index, row.id) {
            val command: suspend (String, String, JSONObject?) -> Unit = { path, method, body ->
                try {
                    account.call(path, method, body)
                    actions.refresh()
                } catch (_: DevFleetExchange.Denied) { signOut() }
            }
            when (view.tab) {
                "machines", "overview" -> {
                    val online = session.fleet(if (row.optBoolean("connected")) "online" else "offline")
                    val cpu = row.obj("reserved").optDouble("cpu_milli", 0.0) / 1000
                    val max = row.obj("managed_ceiling").optDouble("cpu_milli", 0.0) / 1000
                    NessieListRow(row.text("name"), subtitle = devDetails(online, row.text("lifecycle")), meta = "$cpu / $max CPU")
                    if (view.tab == "machines" && live && account.user.text("role") == "admin" &&
                        row.id.matches(Regex("mch_[0-9a-f]{32}")) && row.text("lifecycle") == "ready") {
                        val flags = row.optJSONArray("flags")
                        val drain = !row.obj("local_control").optBoolean("draining") &&
                            (0 until (flags?.length() ?: 0)).none { flags?.optString(it) == "draining" }
                        FleetAction(session, actions, if (drain) "drain" else "resume", row.text("name")) {
                            command("/machines/" + row.id, "PATCH", JSONObject().put("drain", drain))
                        }
                    }
                }
                "services" -> {
                    NessieListRow(row.text("machine_name"), subtitle = row.id, meta = row.text("state"))
                    if (live && account.manage && row.text("state") in setOf("ready", "starting")
                        && row.id.matches(Regex("env_[0-9a-f]{32}"))) {
                        for (name in listOf("renew", "finish")) FleetAction(session, actions, name, row.id) {
                            command("/environments/" + row.id + "/" + name, "POST", null)
                        }
                    }
                }
                "artifacts" -> NessieListRow(row.text("path"), meta = row.optLong("size").toString() + " B")
                "projects" -> NessieListRow(row.text("name"), subtitle = row.id)
                "logs" -> NessieText(row.text("text"))
                "job" -> {
                    JobSummary(session, row)
                    for (name in listOf("logs", "artifacts")) NessieListRow(session.fleet(name),
                        accessory = NessieRowAccessory.Chevron, onClick = { select(FleetView(name, row.id)) })
                    row.rows("attempts").forEach { attempt ->
                        attempt.rows("steps").forEach {
                            NessieListRow(it.text("name"), meta = session.devWord("build.stepState", it.text("state")))
                        }
                    }
                    if (live && account.manage && row.text("phase") != "finished" && row.isNull("outcome")
                        && !row.optBoolean("cancel_requested")) {
                        FleetAction(session, actions, "cancel", row.id) { command("/jobs/" + row.id + "/cancel", "POST", null) }
                        if (row.text("phase") == "queued" && account.user.text("role") == "admin") {
                            FleetAction(session, actions, "unpin", row.id) { command("/jobs/" + row.id + "/unpin", "POST", JSONObject()) }
                        }
                    }
                }
                else -> {
                    val job = if (view.tab == "queue") row.obj("job") else row
                    val id = job.id.ifEmpty { job.text("job_id") }
                    JobSummary(session, job) { if (id.matches(Regex("job_[0-9a-f]{32}"))) select(FleetView("job", id)) }
                    if (view.tab == "compatibility") {
                        row.rows("cells").forEach { cell ->
                            val machine = data.rows("machines").firstOrNull { it.id == cell.text("machine_id") }
                            val reason = cell.obj("blocker").text("message")
                            if (reason.isNotEmpty()) NessieListRow(machine?.text("name").orEmpty(), subtitle = reason)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun JobSummary(session: PageSession, job: JSONObject, open: (() -> Unit)? = null) {
    val project = job.text("project_name").ifBlank { job.text("project") }
    val name = job.text("recipe").ifBlank { job.id.ifEmpty { job.text("job_id") } }
    val outcome = job.obj("outcome").text("type")
    val group = if (outcome in setOf("succeeded", "failed", "timed_out")) "build.stepState" else "native.fleet.outcome"
    val result = session.devWord(group, outcome)
    val phase = session.devWord("build.phase", job.text("phase"))
    val status = if (result.isNotEmpty() && job.text("phase") == "finished") result else devDetails(result, phase)
    val subtitle = devDetails(project, job.obj("queue_reason").text("message"), job.obj("outcome").text("step"))
    NessieListRow(name, subtitle = subtitle, meta = status,
        accessory = if (open == null) null else NessieRowAccessory.Chevron, onClick = open)
}

@Composable
private fun FleetAction(session: PageSession, actions: PageActions, name: String, target: String, run: suspend () -> Unit) {
    var confirming by remember(target, name) { mutableStateOf(false) }
    if (confirming) {
        NessieNotice(devDetails(session.fleet(name), target))
        NessieButton(session.dev("common.cancel"), onClick = { confirming = false })
    }
    NessieButton(session.fleet(if (confirming) "confirm" else name), onClick = {
        if (confirming) {
            confirming = false
            actions.submit(name, session.fleet("unavailable"), run)
        } else confirming = true
    })
}
