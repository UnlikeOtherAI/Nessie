package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.supervisorScope
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Calendar
import java.util.Date
import java.util.TimeZone

@Composable
internal fun DevMachines(session: PageSession) {
    val actions = rememberActions()
    val context = LocalContext.current
    LaunchedEffect(session.route.owner) {
        DevSnapshots.prefetch(context, session, this, "$DEV_API/environments")
    }
    val read = devRead(session, "$DEV_API/machines", actions) { 10_000L }
    val machines = read.value?.rows("machines").orEmpty()
    var online by remember { mutableStateOf(emptyMap<String, Boolean>()) }
    val builds = devRead(session, "$DEV_API/builds", actions) { 10_000L }
    val workers = if (builds.failed) emptyList() else builds.value?.rows("workers").orEmpty()
    DevScreen(session, session.dev("machines.title"), actions) {
        DevChoice(session.dev("machines.views"), "capacity", listOf(
            "capacity" to session.dev("machines.view.capacity"), "monitor" to session.dev("machines.view.monitor"),
            "builds" to session.dev("machines.columns.builds"),
        ), true) { if (it != "capacity") session.open("/dev/machines?view=$it") }
        DevReadResult(session, read, actions, "machines.loadError") {
            if (machines.isEmpty()) DevComputerDoorway(session)
            else listOf("team", "own", "shared").forEach { group ->
                val rows = machines.filter { machine ->
                    val viewer = machine.obj("viewer")
                    when {
                        machine.obj("settings").text("kind") == "team" -> group == "team"
                        viewer.optBoolean("owns") -> group == "own"
                        else -> group == "shared"
                    }
                }
                if (rows.isNotEmpty() || group == "team") NessieCard {
                    NessieCardHeader(session.dev("machines.group.$group.title"))
                    CardText(session.dev("machines.group.$group.description"))
                    if (rows.isEmpty()) NessieText(session.dev("machines.group.team.none"))
                    rows.forEach { machine ->
                        NessieListRow(machine.text("label"), subtitle = devInUse(session, machine.obj("sessions")),
                            subtitleLines = Int.MAX_VALUE, meta = if (machine.isNull("pause")) null else session.dev("pauseAll.pill"),
                            leading = systemMark(machine.text("os"))?.let(NessieRowLeading::Mark),
                            accessory = NessieRowAccessory.Chevron,
                            onClick = { session.open(devMachinePath(machine.id)) })
                        CardText(devAvailability(session, machine.obj("now").obj("sessions"), "machines.takingWork"))
                        CardText(devMachineLoad(session, machine))
                        CardText(devDetails(session.dev("build.provider"), devBuildWorker(session,
                            workers.firstOrNull { it.text("executorId") == machine.id } ?: JSONObject())))
                        CardText(devDetails(session.dev("title"),
                            devAvailability(session, machine.obj("now").obj("builds"), "machines.buildsOpen")))
                        online[machine.id]?.let {
                            NessiePill(session.dev("computersHome.presence.${if (it) "online" else "offline"}.label"),
                                tone = if (it) NessieTone.Success else NessieTone.Neutral)
                        }
                    }
                }
            }
            DevOtherBuildMachines(session, workers.filter { it.text("executorId").isEmpty() })
            DevEnvironments(session, machines)
        }
    }
    val ids = machines.map { it.id }.filter(String::isNotEmpty)
    LaunchedEffect(session.route.owner, LocalGrantRevision.current, ids) {
        while (ids.isNotEmpty() && session.active()) {
            supervisorScope {
                ids.forEach { id ->
                    launch {
                        try {
                            val monitor = session.get("/api/v1/executors/${segment(id)}/monitor")
                            online = online + (id to monitor.optBoolean("online"))
                        } catch (cancelled: CancellationException) { throw cancelled }
                        catch (_: Exception) { online = online - id }
                    }
                }
            }
            delay(5_000)
        }
    }
}

@Composable
internal fun DevComputerDoorway(session: PageSession) {
    NessieCard {
        NessieCardHeader(session.dev("doorway.title"))
        NessieText(session.dev("doorway.body"))
        CardLink(session, session.dev("common.setupDoorway.action", "place" to devDetails(
            session.dev("shell.navigation.admin"), session.dev("shell.adminNav.adminNavigation.groups.computers"),
        )), "/admin/computers")
        CardLink(session, session.dev("doorway.guide"), "https://nessie.works/docs/executors")
    }
}

internal fun devMachineLoad(session: PageSession, machine: JSONObject): String {
    val load = machine.obj("load")
    val cpu = load.optDouble("cpu")
    val used = load.optDouble("memoryUsedBytes")
    val total = load.optDouble("memoryTotalBytes")
    return devDetails(
        if (cpu.isFinite()) session.dev("machines.cpu", "percent" to cpu.toInt()) else "",
        if (used.isFinite() && total > 0.0) session.dev("machines.memory", "percent" to (100 * used / total).toInt())
        else "",
    ).ifBlank { session.dev("machines.noReading") }
}

/** Build machines that run no computer of Dev's. */
@Composable
private fun DevOtherBuildMachines(session: PageSession, workers: List<JSONObject>) {
    if (workers.isEmpty()) return
    NessieCard {
        NessieCardHeader(session.dev("build.other"))
        CardText(session.dev("build.unlinked"))
        workers.forEach { NessieListRow(it.text("label"), subtitle = devBuildWorker(session, it), subtitleLines = 3) }
    }
}

/** Two unregistered connections may carry one name: number them, so no two banners read alike. */
private fun devEnvironmentName(app: JSONObject, all: List<JSONObject>): String {
    val label = app.text("label")
    val same = all.filter { it.text("label") == label }
    return if (same.size > 1) "$label (#${same.indexOf(app) + 1})" else label
}

@Composable
private fun DevEnvironments(session: PageSession, machines: List<JSONObject>) {
    val actions = rememberActions()
    val path = "$DEV_API/environments"
    val read = devRead(session, path, actions)
    val owned = machines.filter { it.obj("viewer").optBoolean("owns") }
    fun write(target: String, method: String, body: JSONObject) {
        actions.submit(target, session.dev("t3.saveError")) {
            session.exchange(target, method, body)
            actions.refresh()
        }
    }
    NessieCard {
        NessieCardHeader(session.dev("t3.title"))
        NessieText(session.dev("t3.description"))
        actions.error?.let { NessieErrorState(it) }
        DevReadResult(session, read, actions, "t3.loadError") { data ->
            val apps = data.rows("unregistered")
            val environments = data.rows("environments")
            if (apps.isEmpty() && environments.isEmpty()) NessieText(session.dev("t3.none"))
            apps.forEach { app ->
                NessieText(session.dev("t3.unregistered", "name" to devEnvironmentName(app, apps)))
                NessieButton(session.dev("t3.useForDev"), enabled = actions.busy == null && !read.loading,
                    onClick = { write(path, "POST", cardJson("instanceId" to app.text("instanceId"), "machineId" to null)) })
            }
            environments.forEach { entry -> key(entry.id) {
                val state = entry.text("state")
                val agents = entry.rows("agents").map { it.text("name") }.filter(String::isNotBlank)
                NessieCardHeader(entry.text("label"), status = session.devWord("t3.state", state))
                CardText(session.devWord("t3.remedy", state))
                NessieText(if (agents.isEmpty()) session.dev("t3.noAgents")
                    else session.dev("t3.agents", "names" to agents.joinToString(", ")))
                val machineId = entry.text("machineId")
                if (entry.optBoolean("viewerOwns")) {
                    DevChoice(session.dev("t3.columns.runsOn"), machineId,
                        listOf("" to session.dev("t3.notSet")) + owned.map { it.id to it.text("label") },
                        actions.busy == null && !read.loading) {
                        write("$path/${segment(entry.id)}", "PATCH", cardJson("machineId" to it.ifBlank { null }))
                    }
                } else {
                    NessieListRow(session.dev("t3.columns.runsOn"),
                        subtitle = machines.firstOrNull { it.id == machineId }?.text("label")
                            ?: session.dev("t3.notSet"))
                }
            } }
        }
        CardLink(session, session.dev("t3.connect"), "/settings/apps/t3-code")
    }
}

@Composable
internal fun DevMachine(session: PageSession, id: String) {
    val actions = rememberActions()
    val read = devRead(session, "$DEV_API/machines", actions) { 10_000L }
    val machine = read.value?.rows("machines")?.firstOrNull { it.id == id }
    val base = "/api/v1/executors/${segment(id)}"
    DevScreen(session, machine?.text("label") ?: session.dev("machines.columns.machine"), actions) {
        DevReadResult(session, read, actions, "machines.loadError") {
            if (machine == null) NessieText(session.dev("monitor.notFound"))
            else {
                DevChoice(session.dev("executors.catalog.computerView"), "availability", listOf(
                    "monitor" to session.dev("executors.catalog.monitor"),
                    "sessions" to session.dev("native.machine.sessions"),
                    "availability" to session.dev("availability.tab"),
                ), true) { if (it != "availability") session.open("/dev/computers/${segment(id)}?view=$it") }
                DevPause(session, machine, "$base/dev-pause", actions)
                key(id, machine.obj("viewer").optBoolean("canManage")) {
                    DevMachineSettings(session, machine, "$base/dev-settings", actions)
                }
                DevMachineLeases(session, id, actions)
            }
        }
    }
}

@Composable
private fun DevPause(session: PageSession, machine: JSONObject, path: String, actions: PageActions) {
    val canManage = machine.obj("viewer").optBoolean("canManage")
    val pause = machine.optJSONObject("pause")
    var choosing by remember { mutableStateOf(false) }
    fun save(method: String, until: Date? = null) {
        actions.submit(path, session.dev("pauseAll.failed")) {
            session.exchange(path, method, if (method == "DELETE") null else cardJson("until" to until?.let(::wireTime)))
            choosing = false
            actions.refresh()
        }
    }
    if (pause != null) {
        val name = pause.obj("by").text("name")
        val time = session.copy.date(pause.text("until"))
        val prefix = if (name.isEmpty()) "on" else "by"
        val suffix = if (time.isEmpty()) "Open" else "Until"
        NessieNotice(session.dev("pauseAll.$prefix$suffix", "name" to name, "time" to time) +
            " " + session.dev("pauseAll.kept"), tone = NessieTone.Warning) {
            if (canManage) NessieButton(session.dev("pauseAll.resume"), enabled = actions.busy == null,
                onClick = { save("DELETE") })
        }
    } else if (canManage) {
        NessieButton(session.dev("pauseAll.action"), enabled = actions.busy == null, onClick = { choosing = !choosing })
        if (choosing) {
            NessieText(session.dev("pauseAll.note"))
            NessieButton(session.dev("pauseAll.hour"), enabled = actions.busy == null,
                onClick = { save("POST", Date(System.currentTimeMillis() + 3_600_000)) })
            NessieButton(session.dev("pauseAll.tomorrow"), enabled = actions.busy == null, onClick = {
                val tomorrow = Calendar.getInstance().apply {
                    add(Calendar.DAY_OF_YEAR, 1)
                    set(Calendar.HOUR_OF_DAY, 8); set(Calendar.MINUTE, 0)
                    set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
                }
                save("POST", tomorrow.time)
            })
            NessieButton(session.dev("pauseAll.manual"), enabled = actions.busy == null, onClick = { save("POST") })
        }
    }
}

@Composable
private fun DevMachineSettings(session: PageSession, machine: JSONObject, path: String, actions: PageActions) {
    val settings = machine.obj("settings")
    var confirmed by remember(settings.toString()) { mutableStateOf<JSONObject?>(null) }
    val value = confirmed ?: settings
    val canManage = machine.obj("viewer").optBoolean("canManage")
    val enabled = canManage && actions.busy == null
    fun write(field: String, next: Any) {
        if (!enabled) return
        actions.submit(field, session.dev("availability.saveError")) {
            confirmed = session.exchange(path, "PUT", cardJson(field to next)).getJSONObject("data")
            actions.refresh()
        }
    }
    if (!canManage) NessieNotice(session.dev("availability.readOnly"))
    NessieCard {
        NessieCardHeader(session.dev("availability.kind.title"))
        NessieText(session.dev("availability.kind.description"))
        DevChoice(session.dev("availability.kind.title"), value.text("kind"),
            listOf("personal", "team").map { it to session.dev("availability.kind.$it.label") }, enabled) {
            write("kind", it)
        }
    }
    DevUseSettings(session, "sessions", value.obj("sessions"), enabled) { write("sessions", it) }
    NessieCard {
        val limit = value.optInt("maxSessions", 1)
        NessieCardHeader(session.dev("availability.limit.title"))
        NessieText(session.dev("availability.limit.description"))
        val limitLabel = session.dev("availability.limit.label")
        NessieListRow(limitLabel, meta = limit.toString())
        if (enabled) NessieStepper(limitLabel, limit, onChange = { write("maxSessions", it) }, min = 1, max = 64)
        if (value.text("kind") == "personal") {
            NessieSwitchRow(session.dev("availability.lend.label"), value.optBoolean("lendToTeam"),
                onChange = { write("lendToTeam", it) }, detail = session.dev("availability.lend.hint"),
                isBusy = actions.busy != null, lockedReason = if (canManage) null else session.dev("availability.readOnly"))
        }
    }
    DevUseSettings(session, "builds", value.obj("builds"), enabled) { write("builds", it) }
}

private val devDays = listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun")
private val devTimeOfDay = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")

@Composable
private fun DevUseSettings(
    session: PageSession, use: String, data: JSONObject, enabled: Boolean, write: (JSONObject) -> Unit,
) {
    val savedHours = data.obj("hours")
    var mode by remember(data.toString()) { mutableStateOf(savedHours.text("mode").ifBlank { "any" }) }
    val savedWeek = savedHours.obj("hours")
    var zone by remember(data.toString()) {
        mutableStateOf(savedWeek.text("timeZone").ifBlank { TimeZone.getDefault().id })
    }
    val days = remember(data.toString()) {
        mutableStateMapOf<String, Pair<String, String>>().apply {
            devDays.forEachIndexed { index, day ->
                val value = savedWeek.optJSONObject("days")?.optJSONObject(day)
                if (value != null) put(day, value.text("start") to value.text("end"))
                else if (savedHours.length() == 0 && index < 5) put(day, "09:00" to "17:00")
            }
        }
    }
    val valid = mode == "any" || zone in TimeZone.getAvailableIDs() && days.isNotEmpty() &&
        days.values.all { (start, end) -> devTimeOfDay.matches(start) && devTimeOfDay.matches(end) && start < end }
    fun payload(on: Boolean): JSONObject {
        val hours = if (mode == "any") null else cardJson("mode" to mode, "hours" to cardJson(
            "timeZone" to zone,
            "days" to cardJson(*devDays.map { day ->
                day to days[day]?.let { cardJson("start" to it.first, "end" to it.second) }
            }.toTypedArray()),
        ))
        return cardJson("enabled" to on, "hours" to hours)
    }
    NessieCard {
        NessieCardHeader(session.dev("availability.$use.title"))
        NessieText(session.dev("availability.$use.description"))
        NessieSwitchRow(session.dev("availability.$use.switch"), data.optBoolean("enabled"), onChange = {
            if (enabled && valid) write(payload(it))
            else if (enabled && !it) write(cardJson("enabled" to false, "hours" to data.opt("hours")))
        }, lockedReason = if (enabled) null else session.dev("availability.readOnly"))
        if (data.optBoolean("enabled")) {
            DevChoice(session.dev("availability.when"), mode, listOf("any", "within", "outside")
                .map { it to session.dev("availability.hours.$it") }, enabled) {
                mode = it
                if (it == "any") write(payload(true))
            }
            if (mode != "any") {
                DevAvailabilityZone(session, zone, enabled) { zone = it }
                val names = java.text.DateFormatSymbols(session.copy.locale).weekdays
                devDays.forEachIndexed { index, day ->
                    val label = names[(index + 1) % 7 + 1]
                    val range = days[day]
                    NessieSwitchRow(label, range != null, onChange = {
                        if (enabled) {
                            if (it) days[day] = "09:00" to "17:00" else days.remove(day)
                        }
                    }, lockedReason = if (enabled) null else label)
                    if (range != null) {
                        NessieTextField(range.first, { days[day] = it to range.second },
                            session.dev("availability.from", "day" to label), enabled = enabled, maxLength = 5)
                        NessieTextField(range.second, { days[day] = range.first to it },
                            session.dev("availability.until", "day" to label), enabled = enabled, maxLength = 5)
                    }
                }
                if (!valid) NessieNotice(session.dev("availability.invalid"), tone = NessieTone.Warning)
                if (enabled) NessieButton(session.copy("Save"), enabled = valid, onClick = { write(payload(true)) })
            }
        }
    }
}

@Composable
private fun DevAvailabilityZone(session: PageSession, zone: String, enabled: Boolean, choose: (String) -> Unit) {
    val title = session.dev("availability.zone")
    var choosing by remember { mutableStateOf(false) }
    val open: (() -> Unit)? = if (enabled) {
        { choosing = true }
    } else null
    NessieListRow(title, subtitle = zone.replace('_', ' '), accessory = NessieRowAccessory.Chevron, onClick = open)
    if (choosing && enabled) {
        val options = remember(zone) { devAvailabilityZoneOptions(zone) }
        NessieSelectSheet(title, true, { choosing = false }, options, title, zone, choose)
    }
}

internal fun devAvailabilityZoneOptions(current: String): List<NessieOption<String>> =
    TimeZone.getAvailableIDs().filter { '/' in it || it == "UTC" || it == current }.sorted().map {
        NessieOption(it, it.replace('_', ' '))
    }
