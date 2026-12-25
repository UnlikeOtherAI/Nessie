package works.nessie.chat

import java.text.NumberFormat
import java.util.Locale

private const val SERVICE_REASON =
    "This workflow runs as a service. A person must start the workflow to run this agent step."

internal fun flowShort(id: String): String = id.take(8)

internal fun AutoLines.flowReason(text: String): String =
    if (text == SERVICE_REASON) adminText("workflows.serviceAgentStepReason") else text

internal fun AutoLines.flowWhen(raw: String): String = if (raw.isEmpty()) "—" else relative(raw)

internal fun AutoLines.flowStep(type: String): String =
    if (type == "agent") adminText("workflows.agent") else word(Auto.adminKey("workflows.stepType." + type), type)

internal fun AutoLines.flowInstallation(status: String): String =
    word(Auto.adminKey("workflows.installationStatus." + status), status)

internal fun AutoLines.flowRun(status: String): String =
    word(Auto.adminKey("workflows.runStatus." + status), status)

internal fun AutoLines.flowStepStatus(status: String): String =
    word(Auto.adminKey("workflows.stepStatus." + status), status)

internal fun AutoLines.flowDuration(start: String, end: String): String? {
    val from = parseTime(start) ?: return null
    val span = (parseTime(end) ?: return null).time - from.time
    return when {
        span < 0 -> null
        span < 1_000 -> adminText("workflows.duration.milliseconds", "count" to span)
        span < 60_000 -> {
            val tenths = NumberFormat.getInstance(session.page.copy.locale).format(Math.round(span / 100.0) / 10.0)
            adminText("workflows.duration.seconds", "count" to tenths)
        }
        else -> adminText("workflows.duration.minutes", "count" to Math.round(span / 60_000.0))
    }
}

/** What a row says about a workflow's installations, from the server's own count. */
internal fun AutoLines.flowInstalled(summary: AutoValue): String? {
    if (summary["total"].number == null) return null
    val total = summary["total"].count
    val active = summary["active"].count
    return when {
        total == 0 -> adminText("workflows.draft")
        active == 0 -> adminCount("workflows.inactive", total)
        active == total -> adminText("workflows.active")
        else -> adminText("workflows.activeOf", "active" to active, "total" to total)
    }
}

/** A workflow as a file: what leaves the app, and what is accepted back (`workflow-transfer.ts`). */
internal object AutoWorkflowFile {
    class Refused(message: String) : Exception(message)

    fun name(template: AutoValue): String {
        val parts = template["name"].text.lowercase(Locale.ROOT).split(Regex("[^a-z0-9]+")).filter { it.isNotEmpty() }
        return parts.joinToString("-").ifEmpty { "workflow" } + ".workflow.json"
    }

    fun write(template: AutoValue): String {
        var file = autoObject("name" to template["name"])
        if (!template["description"].isNull) file = file.setting("description", template["description"])
        for (key in listOf("graph", "triggers", "version")) file = file.setting(key, template[key])
        return file.pretty()
    }

    /** The body that creates the workflow a file holds, or a refusal that names what is wrong with it. */
    fun read(session: AdminSession, text: String): AutoValue {
        val file = AutoValue.parse(text) ?: throw Refused(session.adminText("workflows.invalidJson"))
        if (!file.isObject) throw Refused(session.adminText("workflows.expectedWorkflowObject"))
        if (file["name"].text.isBlank()) throw Refused(session.adminText("workflows.missingWorkflowName"))
        if (!file["graph"].isObject) throw Refused(session.adminText("workflows.missingWorkflowGraph"))
        val steps = file["graph"]["steps"].items
        if (steps.isEmpty()) throw Refused(session.adminText("workflows.missingWorkflowSteps"))
        if (!steps.all { it["id"].isText && it["type"].isText }) {
            throw Refused(session.adminText("workflows.invalidWorkflowStep"))
        }
        var body = autoObject("name" to file["name"], "graph" to file["graph"])
        if (file["description"].isText) body = body.setting("description", file["description"])
        file.fields["triggers"]?.let { body = body.setting("triggers", it) }
        return body
    }
}
