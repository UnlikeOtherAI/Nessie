package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import java.text.Collator

/** Which part of Workflows is open: a workflow, one of its installations, a run, or the failed runs. */
internal data class AutoWorkflowPlace(
    val template: String = "", val installation: String = "", val run: String = "", val failed: Boolean = false,
) {
    companion object {
        fun of(query: Map<String, String>) = AutoWorkflowPlace(
            query["template"].orEmpty(), query["installation"].orEmpty(), query["run"].orEmpty(),
            query["failedRuns"] == "1")
    }
}

/** The Workflows tab: the workflows, and what one leads to (`Workflows.tsx`). */
@Composable
internal fun AutoWorkflows(session: AdminSession, tabs: AutoLines.() -> Unit) {
    var place by remember(session.query) { mutableStateOf(AutoWorkflowPlace.of(session.query)) }
    val now = place
    val before = when {
        now.run.isNotEmpty() -> now.copy(run = "")
        now.installation.isNotEmpty() -> now.copy(installation = "")
        now.template.isNotEmpty() -> now.copy(template = "")
        else -> AutoWorkflowPlace()
    }
    // The way back to what led here: the first line under the tabs, and the phone's own Back.
    val back = { place = before }
    PageBackHandler(session.page, now != AutoWorkflowPlace(), back)
    val head: AutoLines.() -> Unit = {
        tabs()
        button("return", adminText("common.back"), run = back)
    }
    key(now) {
        when {
            now.run.isNotEmpty() -> AutoWorkflowRun(session, now.run, head)
            now.installation.isNotEmpty() ->
                AutoInstallation(session, now.installation, head) { place = now.copy(run = it) }
            now.template.isNotEmpty() && session.viewer.isOwnerOrAdmin -> AutoWorkflowTemplate(
                session, now.template, head, installation = { place = now.copy(installation = it) },
                deleted = { place = AutoWorkflowPlace() })
            now.failed -> AutoFailedRuns(session, head) { place = now.copy(run = it) }
            else -> AutoWorkflowCatalogue(session, tabs) { place = it }
        }
    }
}

@Composable
private fun AutoWorkflowCatalogue(
    session: AdminSession, tabs: AutoLines.() -> Unit, go: (AutoWorkflowPlace) -> Unit,
) {
    val admin = session.viewer.isOwnerOrAdmin
    val list = remember { AutoPages() }
    val failures = remember { AutoQuery() }
    val given = if (session.query["tab"] == "workflows") session.query["search"].orEmpty() else ""
    var search by remember { mutableStateOf(given) }
    var importing by remember { mutableStateOf(false) }
    val sending = remember { AutoWork() }
    val path = list.path("/api/v1/workflows")
    val load = suspend {
        if (admin) list.load(session, path)
        failures.load(session, "/api/v1/workflows/workflow-runs?status=failed&countOnly=true", envelope = true)
    }
    AutoLoad(path) { load() }
    val close: () -> Unit = { if (!sending.busy) importing = false }
    val sheet = if (!importing) null else {
        AutoSheet(session.adminText("workflows.importWorkflow"), sending.busy, close) {
            AutoWorkflowImport(session, sending, close) { template ->
                importing = false
                go(AutoWorkflowPlace(template = template))
            }
        }
    }
    AutoScreen(session, session.adminText("triggers.automations.title"), sheet, load) {
        tabs()
        val answer = failures.data ?: AutoValue.NULL
        val failed = if (failures.failure != null) adminText("workflows.failedRunsError") else {
            val total = answer["meta"]["total"]
            adminCount("workflows.failedCount", if (total.isNull) answer["data"].items.size else total.count)
        }
        row("failed", adminText("workflows.failedToggle"), failed) { go(AutoWorkflowPlace(failed = true)) }
        if (!admin) return@AutoScreen empty("denied", adminText("common.adminAccessRequired"))
        button("new-workflow", adminText("workflows.newWorkflow"), primary = true) {
            session.open("/admin/automations/workflows/designer")
        }
        button("import", adminText("workflows.import")) { importing = true }
        field("workflow-search", adminText("workflows.searchWorkflows"), search, limit = 512) { search = it }
        if (pending(list, adminText("workflows.loadWorkflowsError"))) return@AutoScreen
        val asked = search.trim()
        val order = Collator.getInstance(session.page.copy.locale)
        val shown = list.rows.sortedWith { one, two -> order.compare(one["name"].text, two["name"].text) }.filter {
            it["name"].text.contains(asked, true) || it["description"].text.contains(asked, true)
        }
        if (shown.isEmpty()) {
            empty("empty", if (list.rows.isEmpty()) adminText("workflows.noWorkflows")
                else adminText("workflows.noSearchResults"))
        }
        for (template in shown) {
            val count = template["installationSummary"]["total"].count
            val detail = Auto.joined(
                "v" + template["version"].count,
                adminCount("workflows.stepCount", template["graph"]["steps"].items.size),
                if (count > 0) adminCount("workflows.installationCount", count) else null,
                flowWhen(template["updatedAt"].text))
            row(template.id, template["name"].text, detail, flowInstalled(template["installationSummary"])) {
                go(AutoWorkflowPlace(template = template.id))
            }
        }
        pager(list)
    }
}

@Composable
private fun AutoFailedRuns(session: AdminSession, head: AutoLines.() -> Unit, open: (String) -> Unit) {
    val list = remember { AutoPages() }
    val path = list.path("/api/v1/workflows/workflow-runs", "status" to "failed")
    AutoLoad(path) { list.load(session, path) }
    AutoScreen(session, session.adminText("triggers.automations.title"), refresh = { list.load(session, path) }) {
        head()
        heading("failures", adminText("workflows.failedRuns"))
        if (pending(list, adminText("workflows.failedRunsError"))) return@AutoScreen
        if (list.rows.isEmpty()) empty("empty", adminText("workflows.noFailedRuns"))
        for (run in list.rows) {
            val said = flowReason(run["errorMessage"].text.ifEmpty { run["summary"].text })
            row(run.id, adminText("workflows.runTitle", "id" to flowShort(run.id)),
                said.ifEmpty { adminText("workflows.failedRuns") },
                flowWhen(run["finishedAt"].text.ifEmpty { run["updatedAt"].text })) { open(run.id) }
        }
        pager(list)
    }
}
