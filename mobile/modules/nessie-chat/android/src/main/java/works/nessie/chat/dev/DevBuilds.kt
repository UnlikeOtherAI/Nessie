package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.text.NumberFormat

private const val GUIDE = "https://nessie.works/docs/dev#builderella"

/** The reader's builds: what needs attention, what each computer is running and what still waits. */
@Composable
internal fun DevBuilds(session: PageSession, id: String?) {
    val actions = rememberActions()
    val path = "$DEV_API/builds" + (id?.let { "/${segment(it)}" } ?: "")
    val read = devRead(session, path, actions) { 5_000L }
    var result by remember { mutableStateOf("") }
    DevScreen(session, session.dev("machines.columns.builds"), actions) {
        if (id == null) DevMachineTabs(session, null, "builds")
        if (result.isNotBlank()) NessieNotice(session.devWord("build.result", result))
        DevReadResult(session, read, actions, "build.unavailable") { data ->
            DevBuildStatus(session, data)
            if (id == null) DevBuildFleet(session, data)
            else data.rows("jobs").find { it.id == id }?.let { job ->
                DevBuildDetail(session, job, path, actions, read.failed) { result = it }
            }
        }
    }
}

@Composable
private fun DevBuildStatus(session: PageSession, data: JSONObject) {
    val status = data.text("status")
    if (status == "live") return
    val need = data.text("setupNeed")
    NessieNotice(
        if (need.isEmpty()) session.devWord("build", status) else session.devWord("build.setupNeed", need),
        tone = if (status == "unconfigured") NessieTone.Neutral else NessieTone.Warning)
    CardLink(session, session.dev("common.helpRail.guide"), GUIDE)
}

@Composable
private fun DevBuildFleet(session: PageSession, data: JSONObject) {
    val jobs = data.rows("jobs")
    val flagged = jobs.filter(::devBuildFlag)
    val waiting = jobs.filter { it.text("phase") in setOf("queued", "capturing") }
    val workers = data.rows("workers").sortedByDescending { it.obj("reserved").optDouble("cpu", -1.0) }
    if (flagged.isNotEmpty()) NessieSection(title = session.dev("stage.attention")) {
        DevBuildRows(session, flagged)
    }
    if (data.text("status") != "unavailable" && (workers.isNotEmpty() || waiting.isNotEmpty())) {
        val running = jobs.count {
            it.text("phase") == "executing" && !it.optBoolean("uncertain") && !it.optBoolean("released")
        }
        CardText(devDetails(
            "${session.dev("build.sign.running")} · $running",
            "${session.dev("build.sign.waiting")} · ${waiting.size}",
            devBuildReserved(session, data)))
    } else if (data.text("status") == "live") NessieNotice(session.dev("build.empty"))
    workers.forEach { worker ->
        key(worker.id) {
            val own = jobs.filter { it.text("machineId") == worker.id && !it.optBoolean("released") }
            NessieSection(title = worker.text("label")) {
                CardText(devBuildWorker(session, worker))
                devBuildCapacity(session, worker, own).forEach { CardText(it) }
                if (worker.isNull("executorId")) CardText(session.dev("build.unlinked"))
                worker.optJSONObject("free")?.let { free ->
                    CardText(devDetails(
                        session.dev("build.free"),
                        devMetric(session, free.optDouble("cpu")) + " " + session.dev("monitor.cpu"),
                        session.dev("build.memoryAmount", "value" to devGib(session, free.optDouble("memory")))))
                }
                if (worker.optBoolean("advisory")) CardText(session.dev("build.advisory"))
                DevBuildRows(session, own)
                if (own.isEmpty() && worker.text("state") == "ready") CardText(session.dev("build.empty"))
                if (worker.text("executorId").isNotEmpty()) NessieButton(worker.text("label"), onClick = {
                    session.open(devMachinePath(worker.text("executorId")))
                }, variant = NessieButtonVariant.Plain)
            }
        }
    }
    if (waiting.isNotEmpty()) NessieSection(title = session.dev("build.sign.waiting")) {
        DevBuildRows(session, waiting)
    }
}

@Composable
private fun DevBuildRows(session: PageSession, jobs: List<JSONObject>) {
    jobs.sortedWith(devBuildOrder).forEach { job ->
        NessieListRow(
            devBuildName(session, job), subtitle = devBuildFacts(session, job), subtitleLines = Int.MAX_VALUE,
            meta = session.devWord("build.sign", job.text("sign")),
            accessory = if (devBuildFlag(job)) {
                NessieRowAccessory.Pill(session.dev("stage.attention"), NessieTone.Warning)
            } else NessieRowAccessory.Chevron,
            onClick = { session.open("/dev/builds/${segment(job.id)}") })
    }
}

@Composable
private fun DevBuildDetail(
    session: PageSession, job: JSONObject, path: String, actions: PageActions, stale: Boolean,
    said: (String) -> Unit,
) {
    var confirming by remember(job.id) { mutableStateOf(false) }
    NessieCard {
        NessieListRow(
            devBuildName(session, job), subtitle = devBuildFacts(session, job), subtitleLines = Int.MAX_VALUE,
            meta = session.devWord("build.sign", job.text("sign")))
        job.rows("reasons").forEach {
            NessieNotice(session.devWord("build.reason", it.text("kind")), tone = NessieTone.Warning)
        }
        job.rows("steps").forEach {
            NessieListRow(it.text("name"), meta = session.devWord("build.stepState", it.text("status")))
        }
        if (!job.isNull("stop") && !stale) {
            val shared = job.optBoolean("subscription")
            if (confirming) {
                NessieNotice(session.dev(when {
                    shared -> "build.shared"
                    job.text("phase") == "queued" -> "build.queueLoss"
                    else -> "build.loss"
                }))
                NessieButton(session.dev("build.keep"), onClick = { confirming = false })
            }
            NessieButton(
                session.dev(if (shared) "build.detach" else "build.stop"), enabled = actions.busy == null,
                destructive = true, onClick = {
                    if (!confirming) confirming = true
                    else actions.submit("stop", session.dev("build.result.unconfirmed")) {
                        confirming = false
                        val proof = JSONObject(job.obj("stop").toString()).put("confirmed", true)
                        said(session.post("$path/stop", proof).text("result"))
                        actions.refresh()
                    }
                })
        }
    }
}

private fun devBuildFlag(job: JSONObject) =
    job.text("sign") in setOf("blocked", "silent", "over", "idle") || job.text("phase") == "quarantined"

/** What needs attention first, then the oldest. */
private val devBuildOrder = compareByDescending<JSONObject> { devBuildFlag(it) }
    .thenBy { it.optLong("startedAt", it.optLong("createdAt")) }

private fun devBuildName(session: PageSession, job: JSONObject) =
    job.text("name").ifEmpty { session.dev("build.command") }

internal fun devMetric(session: PageSession, value: Double) = if (value.isNaN()) "—"
else NumberFormat.getNumberInstance(session.copy.locale).apply { maximumFractionDigits = 2 }.format(value)

internal fun devGib(session: PageSession, bytes: Double) = devMetric(session, bytes / 1_073_741_824)

internal fun devDuration(session: PageSession, milliseconds: Long): String {
    val seconds = milliseconds.coerceAtLeast(0) / 1_000
    val minutes = seconds / 60
    val hours = minutes / 60
    return when {
        hours >= 24 -> session.dev("dashboard.duration.days", "days" to hours / 24, "hours" to hours % 24)
        hours > 0 -> session.dev("dashboard.duration.hours", "hours" to hours, "minutes" to minutes % 60)
        else -> session.dev("dashboard.duration.minutes", "minutes" to minutes, "seconds" to seconds % 60)
    }
}

/** Project, revision, the step or why it waits, quiet time, use, duration and what it holds. */
private fun devBuildFacts(session: PageSession, job: JSONObject): String {
    val revision = job.optJSONObject("revision")
    val current = job.optInt("currentStep")
    val reason = job.rows("reasons").firstOrNull()
    val step = when {
        current > 0 -> "$current/${job.optInt("stepCount")}"
        reason != null -> session.devWord("build.reason", reason.text("kind"))
        else -> session.devWord("build.phase", job.text("phase"))
    }
    val start = if (job.isNull("machineId")) "createdAt" else "startedAt"
    val elapsed = if (job.isNull(start)) session.dev("sessionState.unknown") else devDuration(
        session, (if (job.isNull("exitedAt")) job.optLong("observedAt") else job.optLong("exitedAt")) -
            job.optLong(start))
    val activity = devDetails(
        if (job.isNull("quietSeconds")) "" else session.dev("build.sign.quiet") + " · " +
            devDuration(session, job.optLong("quietSeconds") * 1_000),
        if (job.isNull("cpu")) "" else devMetric(session, job.optDouble("cpu")) + " " + session.dev("monitor.cpu"),
        if (job.text("sign") != "silent" || job.isNull("reportedAt")) "" else session.dev("build.reported") + " · " +
            devDuration(session, job.optLong("observedAt") - job.optLong("reportedAt")),
    )
    val held = job.obj("reserved")
    val allocation = devMetric(session, held.optDouble("cpu")) + " " + session.dev("monitor.cpu") + " · " +
        session.dev("build.memoryAmount", "value" to devGib(session, held.optDouble("memory")))
    return listOf(
        job.text("project"),
        if (revision == null) "" else devDetails(
            session.devWord("build.revision", revision.text("role")), revision.text("head").take(12)),
        step, activity, "$elapsed · $allocation",
    ).filter(String::isNotEmpty).joinToString("\n")
}

/** The processors held across the fleet, said only when every worker gives a current figure. */
private fun devBuildReserved(session: PageSession, data: JSONObject): String {
    val workers = data.rows("workers")
    val current = data.text("status") == "live" && workers.isNotEmpty() && workers.all {
        !it.isNull("ceiling") && !it.isNull("reserved") &&
            it.text("state") in setOf("ready", "limited", "paused", "draining")
    }
    if (!current) return ""
    val total = workers.sumOf { it.obj("ceiling").optDouble("cpu") }
    val held = workers.sumOf { it.obj("reserved").optDouble("cpu") }
    return "${session.dev("build.reserved")} · ${devMetric(session, held)} / ${devMetric(session, total)} " +
        session.dev("monitor.cpu")
}

/**
 * What is held of a worker's processors and memory, and what its builds use now. `jobs` are the worker's
 * unreleased builds; "in use" is said only when every one of them reports a figure.
 */
internal fun devBuildCapacity(session: PageSession, worker: JSONObject, jobs: List<JSONObject>): List<String> {
    val held = worker.optJSONObject("reserved") ?: return emptyList()
    val ceiling = worker.optJSONObject("ceiling") ?: return emptyList()
    return listOf("cpu", "memory").map { key ->
        val isMemory = key == "memory"
        fun shown(value: Double) = if (isMemory) devGib(session, value) else devMetric(session, value)
        val inUse = if (jobs.isEmpty() || jobs.any { it.isNull(key) }) Double.NaN
        else jobs.sumOf { it.optDouble(key) }
        val total = shown(ceiling.optDouble(key))
        listOf(
            session.dev(if (isMemory) "monitor.memory" else "monitor.cpu"),
            "${session.dev("build.reserved")} ${shown(held.optDouble(key))} / " +
                if (isMemory) session.dev("build.memoryAmount", "value" to total) else total,
            "${session.dev("build.inUse")} ${shown(inUse)}",
        ).joinToString(" · ")
    }
}

internal fun devBuildWorker(session: PageSession, worker: JSONObject): String {
    val enrollment = worker.text("enrollment")
    val disconnected = enrollment == "offline" || enrollment == "stale"
    val state = worker.text("state")
    val free = worker.optJSONObject("free")
    val full = free != null && (free.optDouble("cpu") == 0.0 || free.optDouble("memory") == 0.0)
    val held = worker.optJSONObject("reserved")
    val ceiling = worker.optJSONObject("ceiling")
    val stale = state in setOf("offline", "silent", "unknown", "stopped", "absent", "unjoined")
    return devDetails(
        if (held == null || ceiling == null) "" else devMetric(session, held.optDouble("cpu")) + " / " +
            devMetric(session, ceiling.optDouble("cpu")) + " " + session.dev("monitor.cpu"),
        if (worker.optInt("visibleBuilds") == 0) ""
        else "${session.dev("machines.columns.builds")} · ${worker.optInt("visibleBuilds")}",
        when {
            full -> session.dev("build.full")
            disconnected -> session.devWord("build.enrollment", enrollment)
            else -> session.devWord("build.worker", state.ifEmpty { "unchecked" })
        },
        if (enrollment.isEmpty() || disconnected) "" else session.devWord("build.enrollment", enrollment),
        if (!stale || worker.isNull("reportedAt")) "" else session.copy.date(
            java.time.Instant.ofEpochMilli(worker.optLong("reportedAt")).toString()),
    )
}
