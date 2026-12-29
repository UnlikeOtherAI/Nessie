package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import works.nessie.ui.*
import kotlin.coroutines.cancellation.CancellationException

/** One computer's reading and how current it is. Presence and the age of a measurement are separate facts. */
internal data class DevMonitorReading(
    val snapshot: JSONObject? = null,
    val online: Boolean = false,
    val stale: Boolean = false,
    val loading: Boolean = true,
    val failed: Boolean = false,
    val denied: Boolean = false,
    val subscriptionsVisible: Boolean = false,
)

@Composable
internal fun DevMonitor(session: PageSession, machine: String?) {
    val actions = rememberActions()
    val view = session.uri.getQueryParameter("view") ?: "monitor"
    val title = if (view == "sessions") "native.machine.sessions" else "machines.view.monitor"
    DevScreen(session, session.dev(title), actions) {
        DevMachineTabs(session, machine, view)
        if (view == "sessions" && machine != null) {
            DevCatalog(session, actions, machine)
            RefreshVisiblePage(session, false, 10_000L, actions::refresh)
        } else {
            val read = devRead(session, "$DEV_API/machines", actions)
            DevReadResult(session, read, actions, "machines.loadError") { data ->
                val computers = data.rows("machines").filter { machine == null || it.id == machine }
                if (computers.isEmpty()) NessieNotice(session.dev("monitor.notFound"))
                else DevMonitorBoard(session, computers, machine != null, actions.version)
            }
        }
    }
}

/** Every listed computer's reading, then the accounts they report, each account once. */
@Composable
private fun DevMonitorBoard(session: PageSession, computers: List<JSONObject>, detail: Boolean, version: Int) {
    var readings by remember { mutableStateOf(emptyMap<String, DevMonitorReading>()) }
    var workers by remember { mutableStateOf(emptyList<JSONObject>()) }
    var jobs by remember { mutableStateOf(emptyList<JSONObject>()) }
    var observedAt by remember { mutableStateOf(0L) }
    val ids = computers.map { it.id }
    val visible = visibleReadKey()
    LaunchedEffect(ids, visible, version) {
        if (visible == null) return@LaunchedEffect
        while (session.active()) {
            // The build report decorates the cards; a reading never depends on it.
            devAttempt { session.get("$DEV_API/builds") }.getOrNull()?.let {
                workers = it.rows("workers")
                jobs = it.rows("jobs")
                observedAt = it.optLong("observedAt")
            }
            readings = coroutineScope {
                ids.map { id -> async { id to devMonitorRead(session, id, readings[id]) } }.awaitAll().toMap()
            }
            delay(5_000L)
        }
    }
    computers.forEach { computer ->
        key(computer.id) {
            DevMonitorMachine(session, computer, readings[computer.id] ?: DevMonitorReading(),
                workers.find { it.text("executorId") == computer.id }, jobs, observedAt, detail)
        }
    }
    DevMonitorAccounts(session, computers, readings)
}

private suspend fun <T> devAttempt(run: suspend () -> T): Result<T> = try {
    Result.success(run())
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    Result.failure(error)
}

/** A network failure keeps the last figures; a refusal drops them. */
private suspend fun devMonitorRead(session: PageSession, id: String, last: DevMonitorReading?): DevMonitorReading =
    devAttempt { session.get("/api/v1/executors/${segment(id)}/monitor") }.fold(
        { data ->
            DevMonitorReading(data.optJSONObject("snapshot"), data.optBoolean("online"), data.optBoolean("stale"),
                loading = false, subscriptionsVisible = data.optBoolean("subscriptionsVisible"))
        },
        { error ->
            if ((error as? PageFailure)?.code in setOf("HTTP_401", "HTTP_403", "HTTP_404")) {
                DevMonitorReading(loading = false, failed = true, denied = true)
            } else (last ?: DevMonitorReading()).copy(loading = false, failed = true)
        })

internal fun devShare(used: Double, total: Double) =
    if (used.isNaN() || !(total > 0)) Double.NaN else minOf(100.0, 100 * used / total)

internal fun devPercent(value: Double) = if (value.isNaN()) "—" else "${Math.round(value)}%"

@Composable
private fun DevMonitorMachine(
    session: PageSession, computer: JSONObject, reading: DevMonitorReading, worker: JSONObject?,
    jobs: List<JSONObject>, observedAt: Long, detail: Boolean,
) {
    val snapshot = reading.snapshot
    val label = computer.text("label")
    val (status, tone) = when {
        reading.failed -> session.dev("dashboard.state.error") to
            if (reading.denied) NessieTone.Danger else NessieTone.Warning
        reading.loading -> session.dev("dashboard.state.connecting") to NessieTone.Neutral
        reading.online -> session.dev("monitor.online") to NessieTone.Success
        else -> session.dev("monitor.offline") to NessieTone.Neutral
    }
    // "From last reading …" whenever the figures are not live.
    val age = if (snapshot == null || reading.failed || (!reading.stale && reading.online)) ""
    else session.dev("dashboard.lastReading", "time" to session.recordSince(snapshot.text("capturedAt")))
    NessieCard {
        NessieListRow(label, subtitle = devDetails(age, snapshot?.text("processor").orEmpty()),
            accessory = NessieRowAccessory.Pill(status, tone),
            onClick = { session.open(devMachinePath(computer.id)) })
        if (reading.denied) {
            NessieNotice(session.dev("dashboard.accessDenied", "computers" to label), tone = NessieTone.Danger)
        } else if (reading.failed) {
            NessieNotice(session.dev("dashboard.readingsFailed", "computers" to label), tone = NessieTone.Warning)
        }
        if (snapshot != null) {
            DevMonitorFigures(session, snapshot, reading.stale)
            DevMonitorProcesses(session, snapshot, detail)
        } else if (!reading.loading && !reading.failed) {
            NessieNotice(session.dev(if (reading.online) "monitor.unavailable" else "dashboard.offlineComputer",
                "computer" to label))
        }
        // Build summary on the card; detailed capacity, baseline reserve and external reservations appear below.
        NessieListRow(session.dev("machines.columns.builds"),
            subtitle = worker?.let { devBuildWorker(session, it) }, subtitleLines = 6,
            accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/dev/machines?view=builds") })
        if (detail && worker != null) {
            val own = jobs.filter { it.text("machineId") == worker.id && !it.optBoolean("released") }
            devBuildBaselineReserve(session, worker)?.let { CardText(it) }
            devBuildCapacity(session, worker, own).forEach { CardText(it) }
            devBuildExternalReservations(session, worker, observedAt).forEach { CardText(it) }
            worker.optJSONObject("free")?.let { free ->
                CardText(devDetails(
                    session.dev("build.free"),
                    devMetric(session, free.optDouble("cpu")) + " " + session.dev("monitor.cpu"),
                    session.dev("build.memoryAmount", "value" to devGib(session, free.optDouble("memory")))))
            }
        }
    }
}

@Composable
private fun DevMonitorFigures(session: PageSession, data: JSONObject, stale: Boolean) {
    fun number(name: String) = data.optDouble(name)
    fun gib(value: Double) = devGib(session, value)
    fun capacity(used: Double, total: Double) =
        session.dev("dashboard.capacity", "used" to gib(used), "total" to gib(total))
    val uptime = data.optLong("uptimeSeconds")
    CardText(devDetails(data.text("hostname"), data.text("address"),
        session.dev("dashboard.up", "days" to uptime / 86_400, "hours" to uptime / 3_600 % 24)))
    val cores = data.optInt("cores")
    if (cores > 0) CardText(devDetails(session.dev("dashboard.cores", "value" to cores),
        if (number("load").isNaN()) ""
        else session.dev("dashboard.load", "value" to devMetric(session, number("load")))))
    NessieListRow(session.dev("monitor.cpu"), meta = devPercent(number("cpu")))
    NessieListRow(session.dev("monitor.gpu"), meta = devPercent(number("gpu")))
    DevMonitorHistory(session, data.rows("history"), stale)
    val used = number("memoryUsedBytes")
    val total = number("memoryTotalBytes")
    NessieListRow(session.dev("monitor.memory"), subtitle = capacity(used, total),
        meta = devPercent(devShare(used, total)))
    val videoTotal = number("gpuMemoryTotalBytes")
    if (videoTotal > 0) {
        val videoUsed = number("gpuMemoryUsedBytes")
        NessieListRow(session.dev("dashboard.vram"), subtitle = capacity(videoUsed, videoTotal),
            meta = devPercent(devShare(videoUsed, videoTotal)))
    }
    val diskUsed = number("diskUsedBytes")
    val diskTotal = number("diskTotalBytes")
    NessieListRow(session.dev("monitor.disk"), subtitle = if (diskUsed.isNaN() || diskTotal.isNaN()) null
    else session.dev("dashboard.free", "value" to gib(diskTotal - diskUsed)),
        meta = devPercent(devShare(diskUsed, diskTotal)))
}

/** Processor and graphics use over the last minute, on a fixed 0–100% scale. */
@Composable
private fun DevMonitorHistory(session: PageSession, history: List<JSONObject>, stale: Boolean) {
    val trace = devMonitorTrace(history.mapNotNull { point ->
        devInstant(point.text("at"))?.let { at ->
            DevMonitorSample(
                at.toEpochMilli(),
                point.optDouble("cpu").takeUnless { it.isNaN() },
                point.optDouble("gpu").takeUnless { it.isNaN() },
            )
        }
    })
    val time = DateTimeFormatter.ofLocalizedTime(FormatStyle.MEDIUM)
        .withLocale(session.copy.locale).withZone(ZoneId.systemDefault())
    NessiePageMargin {
        NessieSeriesChart(
            session.dev("dashboard.history"),
            trace.times.map { time.format(Instant.ofEpochMilli(it)) },
            listOf(
                NessieChartSeries(session.dev("monitor.gpu"), NessieChartTone.Status(NessieTone.Info), trace.gpu),
                NessieChartSeries(session.dev("monitor.cpu"), NessieChartTone.Status(NessieTone.Success), trace.cpu),
            ),
            shape = NessieSeriesShape.Line,
            domain = 0.0..100.0,
            positions = trace.positions,
            format = { devPercent(it) },
        )
        CardText(
            session.dev(
                if (history.isEmpty()) "monitor.noReading"
                else if (stale) "monitor.historyStale" else "monitor.history",
            ),
            role = NessieTextRole.Caption, color = NessieColorRole.InkMuted,
        )
    }
}

/** The busiest process on a fleet card; the computer's own screen lists them all. */
@Composable
private fun DevMonitorProcesses(session: PageSession, data: JSONObject, detail: Boolean) {
    val all = data.rows("processes")
    if (all.isEmpty()) CardText(session.dev("dashboard.noProcesses"))
    all.take(if (detail) all.size else 1).forEach { process ->
        // Windows numbers duplicate instances; the process id already tells them apart.
        val name = process.text("name").let {
            if (data.text("os") == "windows") it.replace(Regex("#\\d+$"), "") else it
        }
        val memory = process.optDouble("memoryBytes")
        NessieListRow(name, subtitle = when {
            memory.isNaN() -> null
            memory >= 1_073_741_824 -> devGib(session, memory) + " GiB"
            else -> devMetric(session, memory / 1_048_576) + " MiB"
        }, meta = devPercent(process.optDouble("cpu")) + " " + session.dev("monitor.cpu"))
    }
}
