package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import works.nessie.ui.NessieTone
import java.text.Collator
import java.util.Date

/** One installation of a workflow: its triggers and its runs (`WorkflowRun.tsx`, Installation). */
@Composable
internal fun AutoInstallation(
    session: AdminSession, id: String, head: AutoLines.() -> Unit, open: (String) -> Unit,
) {
    val admin = session.viewer.isOwnerOrAdmin
    val query = remember { AutoQuery() }
    val template = remember { AutoQuery() }
    val channels = remember { AutoQuery() }
    val triggers = remember { AutoQuery() }
    val runs = remember { AutoPages() }
    val work = remember { AutoWork() }
    val registry = remember { AutoTriggerRegistry(session) }
    var adding by remember { mutableStateOf(false) }
    val path = "/api/v1/workflows/workflow-installations?installationId=" + Auto.query(id)
    val base = "/api/v1/workflows/workflow-installations/" + segment(id)
    val runsPath = runs.path("$base/runs")
    val installation = query.data?.items?.firstOrNull { it.id == id }
    val templateId = installation?.get("workflowTemplateId")?.text.orEmpty()
    AutoLoad {
        query.load(session, path)
        triggers.load(session, "$base/triggers")
        channels.load(session, "/api/v1/messaging/channels")
    }
    AutoLoad(templateId) {
        if (admin && templateId.isNotEmpty()) template.load(session, "/api/v1/workflows/" + segment(templateId))
    }
    AutoLoad(runsPath) { runs.load(session, runsPath) }
    AutoLoad(adding) { if (adding) registry.load() }

    val close = { adding = false }
    val sheet = if (!adding || !admin || installation == null) null else {
        AutoSheet(session.adminText("triggers.editor.createTitle"), close = close) {
            AutoTriggerEditor(session, registry, null, AutoTriggerTarget.installation(id), close) {
                adding = false
                autoLaunch { triggers.load(session, "$base/triggers") }
            }
        }
    }
    AutoScreen(session, session.adminText("triggers.automations.title"), sheet, refresh = {
        query.load(session, path)
        triggers.load(session, "$base/triggers")
        runs.load(session, runsPath)
    }) {
        head()
        val failed = adminText("workflows.loadWorkflowsError")
        if (pending(query, failed)) return@AutoScreen
        if (installation == null) return@AutoScreen empty("missing", failed)
        val status = flowInstallation(installation["status"].text)
        val startable = installation["active"].yes && installation["status"].text != "disabled"
        row("installation", template.data?.get("name")?.text.orEmpty().ifEmpty { flowShort(templateId) },
            adminText("workflows.installation", "id" to flowShort(id)), status)
        button("start", if (work.busy) adminText("workflows.starting") else adminText("workflows.startRun"),
            primary = true, disabled = !startable || work.busy) {
            work.run("start", session) {
                session.autoSend("POST", "$base/run", autoObject("input" to autoObject()))
                runs.load(session, runsPath)
            }
        }
        if (!startable) notice("blocked", adminText("workflows.installationBlocked", "status" to status))
        work.error?.let { notice("start-error", it, NessieTone.Danger) }
        val channel = installation["channelId"].text
        row("channel", adminText("workflows.channel"), if (channel.isEmpty()) adminText("workflows.notBound") else {
            channels.data?.items?.firstOrNull { it.id == channel }?.get("label")?.text.orEmpty()
                .ifEmpty { flowShort(channel) }
        })
        row("version", adminText("workflows.templateVersion"), "v" + installation["workflowTemplateVersion"].count)
        row("created", adminText("workflows.created"), stamp(installation["createdAt"].text))
        row("updated", adminText("workflows.updated"), stamp(installation["updatedAt"].text))

        heading("triggers", adminText("workflows.triggers"))
        if (admin) button("add-trigger", adminText("workflows.addTrigger")) { adding = true }
        triggerRows(triggers)
        heading("runs", adminText("workflows.runs"))
        if (pending(runs, adminText("workflows.runsError"), "runs-")) return@AutoScreen
        if (runs.rows.isEmpty()) empty("no-runs", adminText("workflows.noRuns"))
        for (run in runs.rows) {
            val start = run["startedAt"].text.ifEmpty { run["createdAt"].text }
            val said = run["errorMessage"].text.ifEmpty { run["summary"].text }
            row(run.id, adminText("workflows.runTitle", "id" to flowShort(run.id)),
                Auto.joined(flowWhen(start), flowDuration(start, run["finishedAt"].text), flowReason(said)),
                flowRun(run["status"].text)) { open(run.id) }
        }
        pager(runs)
    }
}

private fun AutoLines.triggerRows(triggers: AutoQuery) {
    if (pending(triggers, prefix = "triggers-")) return
    val rows = triggers.data?.items.orEmpty().map { trigger ->
        val type = trigger["type"].text
        trigger to trigger["name"].text.ifEmpty { word(Auto.adminKey("workflows.triggerType." + type), type) }
    }
    if (rows.isEmpty()) empty("no-triggers", adminText("workflows.noTriggers"))
    val speech = session.page.triggerSpeech()
    val order = Collator.getInstance(session.page.copy.locale)
    for ((trigger, name) in rows.sortedWith { one, two -> order.compare(one.second, two.second) }) {
        val detail = Auto.joined(TriggerFacts.summary(trigger.json, speech),
            TriggerFacts.relative(trigger["nextRunAt"].text, Date(), speech))
        row(trigger.id, name, detail, TriggerFacts.state(trigger.json, speech).label) {
            session.open(Auto.trigger(trigger.id))
        }
    }
}

/** One run of a workflow, step by step (`WorkflowRun.tsx`, WorkflowRun). */
@Composable
internal fun AutoWorkflowRun(session: AdminSession, id: String, head: AutoLines.() -> Unit) {
    val page = remember { AutoRunPage(session, id) }
    AutoLoad { page.load() }
    AutoScreen(session, session.adminText("triggers.automations.title"), refresh = page::load) {
        head()
        page.lines(this)
    }
}

private class AutoRunPage(private val session: AdminSession, private val id: String) {
    private val query = AutoQuery()
    private val work = AutoWork()
    private var opened by mutableStateOf("")
    private val path = "/api/v1/workflows/workflow-runs/" + segment(id)
    private val admin = session.viewer.isOwnerOrAdmin
    private val busy: Boolean get() = work.busy || query.fetching

    suspend fun load() = query.load(session, path)

    private fun act(name: String, address: String) = work.run(name, session) {
        session.autoSend("POST", address, autoObject())
        load()
    }

    fun lines(lines: AutoLines): Unit = with(lines) {
        val failed = adminText("workflows.thisRunError")
        if (pending(query, failed)) return@with
        val answer = query.data ?: AutoValue.NULL
        val run = answer["run"]
        if (run.id != id) return@with empty("missing", failed)
        facts(run)
        commands(run["status"].text)
        Auto.filled(run["errorMessage"].text)?.let { notice("run-error", flowReason(it), NessieTone.Danger) }
        json("run-input", adminText("workflows.runInput"), run["input"])
        json("run-output", adminText("workflows.runOutput"), run["output"])
        heading("steps", adminText("workflows.steps"))
        val steps = answer["steps"].items
        if (steps.isEmpty()) empty("empty", adminText("workflows.noStepRuns"))
        val active = admin && run["status"].text in listOf("pending", "running")
        for (step in steps) stepRun(step, active)
    }

    private fun AutoLines.facts(run: AutoValue) {
        val start = run["startedAt"].text.ifEmpty { run["createdAt"].text }
        val end = run["finishedAt"].text
        row("run", adminText("workflows.runTitle", "id" to flowShort(id)), Auto.joined(
            adminText("workflows.started") + " " + stamp(start),
            if (end.isEmpty()) null else adminText("workflows.finished") + " " + stamp(end),
            flowDuration(start, end)), flowRun(run["status"].text))
        val trigger = run["triggerId"].text
        if (run["privateManualStart"].yes && trigger.isNotEmpty()) {
            row("trigger", adminText("triggers.detail.privateManualStart")) { session.open(Auto.trigger(trigger)) }
        }
        Auto.filled(run["retriedFromWorkflowRunId"].text)?.let {
            row("retry-of", adminText("workflows.retryOf"), flowShort(it))
        }
    }

    private fun AutoLines.commands(status: String) {
        if (admin && status in listOf("pending", "running")) {
            val label = if (work.running == "cancel") {
                adminText("workflows.cancelling")
            } else {
                adminText("workflows.cancel")
            }
            button("cancel", label, danger = true, disabled = busy) { act("cancel", "$path/cancel") }
        }
        if (admin && status in listOf("cancelled", "completed", "failed")) {
            val label = if (work.running == "retry") adminText("workflows.retrying") else adminText("workflows.retry")
            button("retry-run", label, disabled = busy) { act("retry", "$path/retry") }
        }
        work.error?.let { notice("action-error", it, NessieTone.Danger) }
    }

    /** What went in or came out: a line that opens to the value itself. */
    private fun AutoLines.json(name: String, label: String, value: AutoValue) {
        if (value.isEmpty) return
        val expanded = opened == name
        row(name, label, if (expanded) value.pretty() else null) { opened = if (expanded) "" else name }
    }

    private fun AutoLines.stepRun(step: AutoValue, active: Boolean) {
        row(step.id, "${step["sequence"].count + 1}. " + step["title"].text, Auto.joined(
            flowStep(step["stepType"].text), flowDuration(step["startedAt"].text, step["finishedAt"].text),
            Auto.filled(step["agentRunId"].text)?.let { adminText("workflows.agentRun", "id" to flowShort(it)) },
            Auto.filled(step["taskId"].text)?.let { adminText("workflows.task", "id" to flowShort(it)) },
            flowReason(step["errorMessage"].text)), flowStepStatus(step["status"].text))
        val status = step["status"].text
        if (active && (status == "pending" || status == "blocked")) {
            move(step, "skip", adminText("workflows.skip"))
            if (status == "pending") {
                move(step, "block", adminText("workflows.block"))
            } else {
                move(step, "unblock", adminText("workflows.unblock"))
            }
        }
        json("input-" + step.id, adminText("workflows.input"), step["input"])
        json("output-" + step.id, adminText("workflows.output"), step["output"])
    }

    private fun AutoLines.move(step: AutoValue, name: String, label: String) =
        button(name + "-" + step.id, label, disabled = busy) {
            act(name, "/api/v1/workflows/workflow-step-runs/" + segment(step.id) + "/" + name)
        }
}
