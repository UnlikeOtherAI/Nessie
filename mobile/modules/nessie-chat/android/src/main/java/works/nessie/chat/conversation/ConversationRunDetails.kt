package works.nessie.chat

import android.icu.text.MeasureFormat
import android.icu.text.NumberFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*
import kotlin.math.max
import kotlin.math.roundToLong

private class RunSource(val key: String, val label: String, val href: String)

private val managedWords = mapOf(
    "crmWatch" to "watch.open", "ownerSms" to "numberMyPersonal",
    "guestBooking" to "managedSource.guestBooking", "agentEmail" to "email.openMailbox",
)
private val managedRoots = listOf("/comms/records/deepcrm/", "/admin/teams/", "/admin/agents/")

private fun runSource(copy: PageCopy, entry: JSONObject): RunSource? {
    entry.optJSONObject("managedSource")?.let { managed ->
        val word = managedWords[managed.text("kind")] ?: return null
        val href = managed.text("href")
        if (managedRoots.none { href.startsWith(it) }) return null
        return RunSource("${managed.text("kind")}:$href", copy(word), href)
    }
    val trigger = entry.text("triggerId").ifEmpty { return null }
    val label = if (entry.optBoolean("privateManualStart")) copy("detail.privateManualStart")
        else entry.text("name").ifEmpty { copy("child.thoughtProcess.trigger") }
    return RunSource(trigger, label, "/admin/automations/triggers/${segment(trigger)}")
}

/** What started a run: the triggers or managed sources the server names for it. Nothing when there are none. */
@Composable
internal fun RunStartedBy(session: PageSession, id: String, open: (String) -> Unit) {
    var sources by remember(id) { mutableStateOf<List<RunSource>>(emptyList()) }
    LaunchedEffect(id) {
        sources = try {
            withContext(PageReadMode(forceNetwork = true)) {
                session.page("/api/v1/agents/runs/${segment(id)}/started-by").rows("data")
            }.mapNotNull { runSource(session.copy, it) }.associateBy { it.key }.values.toList()
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { emptyList() }
    }
    if (sources.isEmpty()) return
    NessieText(session.copy("child.thoughtProcess.startedBy"), color = NessieColorRole.InkMuted)
    sources.forEach { source -> NessieLink(source.label, onClick = { open(source.href) }) }
}

private class RunTiming(val stages: JSONObject?)

/** Where a finished run's time went, for a platform operator only: the web's Timing section. */
@Composable
internal fun RunTimingSection(session: PageSession, id: String) {
    val copy = session.copy
    var operator by remember(id) { mutableStateOf(false) }
    var timing by remember(id) { mutableStateOf<RunTiming?>(null) }
    var failed by remember(id) { mutableStateOf(false) }
    LaunchedEffect(id) {
        try {
            operator = session.get("/api/auth/me").obj("user").optBoolean("superAdmin")
            if (!operator) return@LaunchedEffect
            val page = withContext(PageReadMode(forceNetwork = true)) {
                session.get("/api/v1/billing-platform/ledger/runs/timing?runId=${segment(id)}&limit=1")
            }
            timing = RunTiming(page.rows("runs").firstOrNull()?.optJSONObject("stages"))
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { failed = true }
    }
    if (!operator) return
    NessieSectionHeader(copy("runTiming.title"))
    val stages = timing?.stages
    when {
        failed -> PageNote(copy("runTiming.loadFailed"))
        timing == null -> PageNote(copy("runTiming.loading"))
        stages == null -> PageNote(copy("runTiming.unavailable"))
        else -> {
            val words = RunTimingWords(copy)
            PageNote(words.word("runTiming.total",
                "total" to words.duration(stages.optDouble("deliveredMs", 0.0))))
            words.lines(stages).forEach { line ->
                NessieListRow(line.label, subtitle = line.details.ifEmpty { null }, meta = line.time,
                    titleLines = Int.MAX_VALUE, subtitleLines = Int.MAX_VALUE)
            }
        }
    }
}

private class RunTimingLine(val label: String, val time: String, val details: String = "")

/** The rows of `run-timing-presentation.ts`, in the order the run lived them. */
private class RunTimingWords(private val copy: PageCopy) {
    fun word(key: String, vararg values: Pair<String, Any?>) = copy.text("NativeChat", key, *values)

    fun duration(milliseconds: Double): String {
        val ms = max(0.0, milliseconds)
        fun unit(value: Double, unit: MeasureUnit, digits: Int): String {
            val numbers = NumberFormat.getInstance(copy.locale).apply { maximumFractionDigits = digits }
            return MeasureFormat.getInstance(copy.locale, MeasureFormat.FormatWidth.NARROW, numbers)
                .format(Measure(value, unit))
        }
        return when {
            ms < 1000 -> unit(ms.roundToLong().toDouble(), MeasureUnit.MILLISECOND, 0)
            ms < 60_000 -> unit(ms / 1000, MeasureUnit.SECOND, 1)
            else -> unit(ms / 60_000, MeasureUnit.MINUTE, 1)
        }
    }

    private fun count(value: Double) = NumberFormat.getInstance(copy.locale).format(value)

    private fun span(from: Double, to: Double) = max(0.0, (to - from).roundToLong().toDouble())

    private fun JSONObject.number(key: String): Double? =
        if (isNull(key)) null else optDouble(key).takeUnless { it.isNaN() }

    private fun call(attempt: JSONObject): RunTimingLine {
        val dispatched = attempt.number("dispatchedMs") ?: 0.0
        val accepted = attempt.number("acceptedMs")
        val details = mutableListOf(word("runTiming.startedAt", "at" to duration(dispatched)))
        (attempt.number("leasedMs") ?: accepted)?.let {
            details += word("runTiming.computerTook", "wait" to duration(span(dispatched, it)))
        }
        attempt.number("firstFrameMs")?.let {
            details += word("runTiming.firstOutput", "wait" to duration(span(accepted ?: dispatched, it)))
        }
        attempt.number("generationMs")?.let { details += word("runTiming.modelTime", "time" to duration(it)) }
        val adapters = attempt.obj("promptTokensByAdapter")
        val prompt = adapters.keys().asSequence().sumOf { adapters.optDouble(it, 0.0) }
        if (prompt > 0) details += word("runTiming.promptTokens", "tokens" to count(prompt))
        attempt.number("memoryBudgetTokens")?.let { budget ->
            val memory = listOf("memory_cards", "memory_procedures", "memory_thoughts", "memory_learned")
            val used = memory.sumOf { adapters.optDouble(it, 0.0) }
            details += word("runTiming.memory.total", "budget" to count(budget), "tokens" to count(used))
            (memory + listOf("todo_facts", "admitted_checkpoint")).forEach {
                details += word("runTiming.memory.section.$it", "tokens" to count(adapters.optDouble(it, 0.0)))
            }
        }
        val purpose = attempt.text("purpose").ifEmpty { "unfinished" }
        return RunTimingLine(
            word("runTiming.call.$purpose", "lane" to copy("runTiming.lane.${attempt.text("lane")}")),
            duration(span(dispatched, attempt.number("resultMs") ?: dispatched)),
            details.joinToString("\n"),
        )
    }

    fun lines(stages: JSONObject): List<RunTimingLine> {
        fun line(id: String, from: Double, to: Double) =
            RunTimingLine(copy("runTiming.stage.$id"), duration(span(from, to)))
        val lines = mutableListOf<RunTimingLine>()
        val claimed = stages.number("runClaimedMs") ?: 0.0
        val setup = stages.number("setupDoneMs")
        val created = stages.number("runCreatedMs") ?: stages.number("decidedMs")
        stages.number("decideClaimedMs")?.let {
            lines += line("pickedUp", 0.0, it)
            lines += line("deciding", it, created ?: it)
        }
        lines += line("queued", created ?: 0.0, claimed)
        if (setup != null) lines += line("setup", claimed, setup)
        val attempts = stages.rows("attempts")
        lines += attempts.map { call(it) }
        if (stages.optBoolean("deliveryUnmeasured")) return lines
        var last = max(claimed, setup ?: claimed)
        attempts.forEach { last = max(last, it.number("resultMs") ?: 0.0) }
        lines += line("delivering", last, stages.number("deliveredMs") ?: last)
        return lines
    }
}
