package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val installations = "/api/v1/workflows/workflow-installations"

private fun PageCopy.runOutcome(run: JSONObject): String {
    val state = when (run.text("status")) {
        "pending" -> "Pending"
        "running" -> "Running"
        "waiting_approval" -> "Waiting for approval"
        "waiting_input" -> "Waiting for input"
        "failed" -> "Failed"
        "cancelled" -> "Cancelled"
        else -> "Completed"
    }
    return invoke("Last run: %@ %@", invoke(state), date(run.text("createdAt")))
}

@Composable
internal fun ConversationAutomations(session: PageSession, route: ConversationRoute, actions: PageActions) {
    val t = session.copy
    val read = readPage(installations to route.channel, actions.version) {
        session.page(conversationQuery(installations, "channelId" to route.channel, "limit" to "100")).rows("data")
    }
    val roles = readPage(session.route.owner, actions.version) {
        session.get("/api/auth/me").obj("user").cardStrings("roleIds")
    }
    val admin = !roles.loading && !roles.failed && roles.value.orEmpty().any { it == "admin" || it == "owner" }
    val names = readPage(route.channel, actions.version) {
        session.page("/api/v1/workflows?limit=100").rows("data").associate { it.id to it.conversationLabel() }
    }
    ConversationReadStatus(session, read, actions)
    if (read.value?.isEmpty() == true) NessieEmptyState(t("No automations on this channel"))
    var note by remember(route.channel) { mutableStateOf("") }
    if (note.isNotEmpty()) NessieNotice(note, tone = NessieTone.Success, onDismiss = { note = "" })
    for (row in read.value.orEmpty()) key(row.id) {
        val id = segment(row.id)
        if (id.isNotEmpty()) {
            val path = "$installations/$id"
            val history = readPage(path, actions.version) {
                session.page("$path/runs").rows("data")
            }
            val title = names.value?.get(row.text("workflowTemplateId")).orEmpty()
                .ifBlank { row.conversationLabel() }.ifBlank { row.obj("workflow").conversationLabel() }
                .ifBlank { t("Workflow") }
            val state = row.text("status")
            val caption = when (state) {
                "disabled" -> "Disabled"
                "draft" -> "Draft"
                "paused" -> "Paused"
                else -> "Active"
            }
            val paused = state == "paused"
            val last = history.value?.let { it.firstOrNull()?.let(t::runOutcome) ?: t("Never run") }
            NessieListRow(title, subtitle = last, meta = t(caption), accessory = NessieRowAccessory.Chevron, onClick = {
                session.open(conversationQuery("/admin/automations", "tab" to "workflows", "installation" to row.id))
            })
            if (history.failed) NessieErrorState(t("Try again"), layout = NessieStateLayout.Inline, onRetry = actions::refresh)
            NessieButton(t("Run now"), {
                actions.submit(id, t("Try again")) {
                    note = ""
                    session.post("$path/run", JSONObject())
                    note = t("%@ is running.", title)
                    actions.refresh()
                }
            }, enabled = state == "active" && actions.busy == null)
            if (admin && (paused || state == "active")) NessieButton(t(if (paused) "Resume" else "Pause"), {
                actions.submit(id, t("Try again")) {
                    note = ""
                    session.exchange(path, "PATCH", JSONObject().put("status", if (paused) "active" else "paused"))
                    note = t(if (paused) "%@ is active again." else "%@ is paused.", title)
                    actions.refresh()
                }
            }, enabled = actions.busy == null)
        }
    }
}
