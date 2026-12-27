package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue

/** Domain A6: Automations, Triggers, Batch Jobs & Workflow Designer. */
@Composable
internal fun AdminAutomationsRouter(session: AdminSession) {
    when (val section = session.route.section) {
        is AdminSection.Trigger -> key(section.id) { AutoTrigger(session, section.id) }
        AdminSection.NewBatch -> AutoNewBatch(session)
        is AdminSection.Batch -> key(section.id) { AutoBatch(session, section.id) }
        AdminSection.NewWorkflow -> AutoDesigner(session, null)
        is AdminSection.WorkflowDesigner -> key(section.id) { AutoDesigner(session, section.id) }
        else -> AutoHome(session)
    }
}

private val HOME_TABS = listOf("triggers", "batch-jobs", "workflows")

/** Schedules and triggers, batch jobs, and workflows of several steps, one tab each (`Automations.tsx`). */
@Composable
private fun AutoHome(session: AdminSession) {
    val query = session.query
    var tab by remember(query) { mutableStateOf(query["tab"]?.takeIf { it in HOME_TABS } ?: HOME_TABS.first()) }
    // An agent's own page sends a person here to add a trigger by hand: once, not at every return to the tab.
    var creating by remember { mutableStateOf(query["new"] == "1") }
    val strip: AutoLines.() -> Unit = {
        tabs("automations", tab, listOf(
            AutoChoice("triggers", adminText("triggers.automations.tabs.triggers")) { tab = "triggers" },
            AutoChoice("batch-jobs", adminText("triggers.automations.tabs.batchJobs")) { tab = "batch-jobs" },
            AutoChoice("workflows", adminText("triggers.automations.tabs.workflows")) { tab = "workflows" }))
    }
    val trigger = query["trigger"].orEmpty()
    val space = query["documentSpace"].orEmpty()
    val page = query["documentPage"].orEmpty()
    when {
        tab == "batch-jobs" -> AutoBatchList(session, strip)
        tab == "workflows" -> AutoWorkflows(session, strip)
        // An older link to one trigger of the list.
        trigger.isNotEmpty() -> key(trigger) { AutoTrigger(session, trigger) }
        space.isNotEmpty() && page.isNotEmpty() -> AutoDocumentTrigger(session, space, page)
        else -> AutoTriggers(session, creating, { creating = it }, strip)
    }
}
