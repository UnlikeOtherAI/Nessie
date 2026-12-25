package works.nessie.chat

import androidx.compose.runtime.*
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

/**
 * One build, as the web's build page shows it: how it stands and why, the ticket and the revision it
 * checks, what it has done and used, its steps, and a question about it for the person's assistant.
 * `worker` is the label of the computer that runs it, and empty while it waits for one.
 */
@Composable
internal fun DevBuildDetail(
    session: PageSession, job: JSONObject, worker: String, path: String, actions: PageActions, stale: Boolean,
    said: (String) -> Unit,
) {
    val sign = job.text("sign")
    NessieCard {
        NessieListRow(
            devBuildName(session, job), subtitle = devDetails(worker, devBuildFacts(session, job)),
            subtitleLines = Int.MAX_VALUE, meta = session.devWord("build.sign", sign))
        // What a sign that needs explaining means for the person.
        if (sign in setOf("idle", "silent", "blocked", "stopping")) {
            NessieNotice(
                session.dev("build.evidence.$sign"),
                tone = if (sign == "stopping") NessieTone.Info else NessieTone.Warning)
        }
        CardText(
            devDetails(job.id, devBuildMoment(session, job, "observedAt")),
            role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
        DevBuildAsk(session, job)
        if (!job.isNull("stop") && !stale) DevBuildStop(session, job, path, actions, said)
    }
    DevBuildRevisions(session, job)
    val reasons = job.rows("reasons")
    if (reasons.isNotEmpty()) NessieCard {
        NessieCardHeader(session.dev("build.sign.waiting"))
        reasons.forEach { reason ->
            NessieNotice(
                devDetails(
                    session.devWord("build.reason", reason.text("kind")),
                    if (reason.optBoolean("permanent")) session.dev("build.permanent") else ""),
                tone = NessieTone.Warning)
        }
    }
    DevBuildActivity(session, job)
    DevBuildSteps(session, job)
}

/** The ticket the build belongs to, and the exact revision, snapshot, check and artifacts it vouches for. */
@Composable
private fun DevBuildRevisions(session: PageSession, job: JSONObject) {
    val revisions = job.rows("revisions").ifEmpty { listOfNotNull(job.optJSONObject("revision")) }
    revisions.forEach { revision ->
        NessieSection(title = session.dev("build.revision.title")) {
            val checked = if (revision.text("role") == "verifier") revision.text("status") else ""
            NessieListRow(
                session.dev("ticket.title"),
                subtitle = devDetails(
                    session.devWord("build.revision", revision.text("role")),
                    session.devWord("build.revision", checked)),
                leading = NessieRowLeading.Icon(NessieIconName.Ticket),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open(devTicketPath(revision.text("taskId"))) })
            NessieValueRow(session.dev("build.revision.commit"), revision.text("head"), isMonospaced = true)
            NessieValueRow(session.dev("build.revision.snapshot"), revision.text("snapshotId"), isMonospaced = true)
            if (revision.text("checkId").isNotEmpty()) {
                NessieValueRow(session.dev("build.revision.check"), revision.text("checkId"), isMonospaced = true)
            }
            val artifacts = revision.rows("artifacts").map { it.text("digest") }
            if (artifacts.isNotEmpty()) {
                NessieValueRow(
                    session.dev("build.revision.artifacts"), artifacts.joinToString("\n"), isMonospaced = true)
            }
        }
    }
}

/** When things happened to the build, what it holds and uses, and its processor use over the last minute. */
@Composable
private fun DevBuildActivity(session: PageSession, job: JSONObject) {
    val held = job.obj("reserved")
    NessieSection(title = session.dev("build.activity")) {
        NessieValueRow(session.dev("build.phase.queued"), devBuildMoment(session, job, "createdAt"))
        NessieValueRow(session.dev("build.reserved"), devBuildAllocation(session, job))
        job.optJSONObject("attempt")?.let {
            NessieValueRow(session.dev("build.attempt"), it.optLong("generation").toString())
        }
        if (job.text("outcome").isNotEmpty()) {
            NessieValueRow(session.dev("build.outcome"), session.devWord("build.resultName", job.text("outcome")))
        }
        if (job.text("machineId").isNotEmpty()) {
            NessieValueRow(session.dev("build.started"), devBuildMoment(session, job, "startedAt"))
            NessieValueRow(session.dev("build.stepChanged"), devBuildMoment(session, job, "lastStepChangeAt"))
            NessieValueRow(
                session.dev("monitor.cpu"),
                devMetric(session, job.optDouble("cpu")) + " / " + devMetric(session, held.optDouble("cpu")))
            NessieValueRow(
                session.dev("monitor.memory"),
                session.dev(
                    "build.memoryAmount",
                    "value" to devGib(session, job.optDouble("memory")) + " / " +
                        devGib(session, held.optDouble("memory"))))
            NessieValueRow(session.dev("build.processes"), devMetric(session, job.optDouble("processes")))
            NessieValueRow(session.dev("build.reported"), devBuildMoment(session, job, "reportedAt"))
        }
        if (job.optBoolean("released")) {
            NessieValueRow(session.dev("build.released"), devBuildMoment(session, job, "releasedAt"))
        }
    }
    val history = job.rows("history")
    if (history.size > 1 && held.optDouble("cpu", 0.0) > 0) DevBuildHistory(session, job, history)
}

/** Processor use as a share of what the build holds. */
@Composable
private fun DevBuildHistory(session: PageSession, job: JSONObject, history: List<JSONObject>) {
    val held = job.obj("reserved").optDouble("cpu")
    val trace = devMonitorTrace(
        history.filter { job.optLong("observedAt") - it.optLong("at") <= 60_000 }.map { point ->
            val share = point.optDouble("cpu").takeUnless { it.isNaN() }?.let { minOf(100.0, it * 100 / held) }
            DevMonitorSample(point.optLong("at"), share, null)
        },
    )
    val time = DateTimeFormatter.ofLocalizedTime(FormatStyle.MEDIUM)
        .withLocale(session.copy.locale).withZone(ZoneId.systemDefault())
    NessiePageMargin {
        CardText(
            session.dev("monitor.cpuHistory"), role = NessieTextRole.Caption, color = NessieColorRole.InkMuted)
        NessieSeriesChart(
            session.dev("monitor.cpuHistory"),
            trace.times.map { time.format(Instant.ofEpochMilli(it)) },
            listOf(NessieChartSeries(
                session.dev("monitor.cpu"), NessieChartTone.Status(NessieTone.Success), trace.cpu)),
            shape = NessieSeriesShape.Line,
            domain = 0.0..100.0,
            positions = trace.positions,
            format = { devPercent(it) },
        )
    }
}

/** The build's steps in order, each with how it went and how long it took. */
@Composable
private fun DevBuildSteps(session: PageSession, job: JSONObject) {
    val steps = job.rows("steps")
    if (steps.isEmpty()) return
    val offset = job.optInt("stepOffset")
    NessieCard {
        NessieCardHeader(session.dev("build.step"))
        if (steps.size < job.optInt("stepCount")) {
            CardText(session.dev(
                "build.stepRange", "first" to offset + 1, "last" to offset + steps.size,
                "total" to job.optInt("stepCount")))
        }
        steps.forEachIndexed { index, step ->
            val number = offset + index + 1
            val name = step.text("name")
            val end = listOf(step to "end", job to "exitedAt", job to "observedAt")
                .firstOrNull { (from, key) -> !from.isNull(key) }?.let { (from, key) -> from.optLong(key) }
            val took = if (step.isNull("start") || end == null) ""
            else devDuration(session, end - step.optLong("start"))
            NessieListRow(
                if (name.isEmpty()) session.dev("build.unnamedStep", "number" to number) else "$number · $name",
                subtitle = devDetails(session.devWord("build.stepState", step.text("status")), took))
        }
    }
}

/** A question whose answer never came. Asking again repeats it with its id, so it is not asked twice. */
private class DevBuildQuestion(val message: String) {
    val id: String = UUID.randomUUID().toString()
}

/** Starts a conversation with the person's own assistant about this build. */
@Composable
private fun DevBuildAsk(session: PageSession, job: JSONObject) {
    val asking = rememberActions()
    var unanswered by remember(job.id) { mutableStateOf<DevBuildQuestion?>(null) }
    asking.error?.let { NessieNotice(it, tone = NessieTone.Danger) }
    NessieButton(
        session.dev("build.ask"), icon = NessieIconName.Sparkles, isLoading = asking.busy != null,
        enabled = asking.busy == null,
        onClick = {
            var sending = false
            asking.submitRecovering("ask", { error ->
                if (sending && error.refusedForGood && (error as? PageFailure)?.code != "HTTP_401") unanswered = null
                session.dev("build.askFailed")
            }) {
                val assistant = session.post("/api/v1/messaging/personal-assistant/bootstrap", JSONObject())
                val agent = assistant.obj("agent").id
                val channel = assistant.obj("channel").id
                if (agent.isEmpty() || channel.isEmpty()) throw PageFailure("ASSISTANT_UNAVAILABLE")
                val question = unanswered
                    ?: DevBuildQuestion(devBuildQuestion(session, job)).also { unanswered = it }
                sending = true
                val conversation = session.post(
                    "/api/v1/agents/${segment(agent)}/conversations",
                    JSONObject().put("channelId", channel).put("message", question.message)
                        .put("clientMessageId", question.id),
                ).obj("conversation")
                unanswered = null
                val room = conversation.obj("channel").id.ifEmpty { channel }
                if (conversation.id.isNotEmpty()) ConversationArrival.expect(conversation.id)
                session.open("/channels/" + segment(room) +
                    (if (conversation.id.isEmpty()) "" else "/threads/" + segment(conversation.id)))
            }
        })
}

/** Stopping a build, taking it off the queue or leaving a shared one, after the person confirms. */
@Composable
private fun DevBuildStop(
    session: PageSession, job: JSONObject, path: String, actions: PageActions, said: (String) -> Unit,
) {
    var confirming by remember(job.id) { mutableStateOf(false) }
    val shared = job.optBoolean("subscription")
    val queued = job.text("phase") == "queued"
    if (confirming) {
        NessieNotice(session.dev(when {
            shared -> "build.shared"
            queued -> "build.queueLoss"
            else -> "build.loss"
        }))
        NessieButton(session.dev("build.keep"), onClick = { confirming = false })
    }
    NessieButton(
        session.dev(if (shared) "build.detach" else if (queued) "build.remove" else "build.stop"),
        enabled = actions.busy == null, destructive = true, onClick = {
            if (!confirming) confirming = true
            else actions.submit("stop", session.dev("build.result.unconfirmed")) {
                confirming = false
                val proof = JSONObject(job.obj("stop").toString()).put("confirmed", true)
                said(session.post("$path/stop", proof).text("result"))
                actions.refresh()
            }
        })
}

/** The moment of an event the server gives in milliseconds, or that it is not known. */
private fun devBuildMoment(session: PageSession, job: JSONObject, key: String): String {
    val at = if (job.isNull(key)) 0L else job.optLong(key)
    if (at <= 0) return session.dev("sessionState.unknown")
    return DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM)
        .withLocale(session.copy.locale).withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli(at))
}

/** What the assistant is asked about a build, with the figures the person sees. */
private fun devBuildQuestion(session: PageSession, job: JSONObject): String = (
    listOf(
        session.dev(
            "build.prompt", "id" to job.id, "time" to devBuildElapsed(session, job),
            "cpu" to devMetric(session, job.optDouble("cpu"))),
        session.devWord("build.sign", job.text("sign")),
        session.dev("build.reserved") + " " + devBuildAllocation(session, job),
        session.dev("monitor.memory") + " " +
            session.dev("build.memoryAmount", "value" to devGib(session, job.optDouble("memory"))),
    ) + job.rows("reasons").map { session.devWord("build.reason", it.text("kind")) }
    ).joinToString(" · ")
