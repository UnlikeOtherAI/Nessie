package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * The schedules of a dashboard's own conversation, read-only, as the web's Triggers section lists them
 * there: live ones first, then the one-off schedules that have run. Asking in the conversation changes them.
 */
@Composable
internal fun ConversationDashboardTriggers(
    session: PageSession, dashboard: String, agent: JSONObject, actions: PageActions,
) {
    val t = session.copy
    val path = "/api/v1/integrations/dashboards/${segment(dashboard)}/triggers"
    val read = readPageWithPolicy(path, actions.version, clearOnAccessLoss = true) {
        session.page(path).rows("data")
    }
    val (done, live) = read.value.orEmpty().partition { it.optBoolean("done") }
    NessieText(t("Ask in this conversation to schedule dashboard updates, review their instructions, or cancel your scheduled work."))
    val mailboxes = rememberTriggerMailboxes(session, agent.id, live, actions)
    for (trigger in live) key(trigger.id) { DashboardTriggerRow(session, trigger, completed = false, mailboxes) }
    if (done.isNotEmpty()) NessieSection(title = t("Completed")) {
        for (trigger in done) key(trigger.id) { DashboardTriggerRow(session, trigger, completed = true, mailboxes) }
    }
    when {
        read.failed -> NessieErrorState(t("Could not load dashboard schedules."), onRetry = actions::refresh)
        read.loading && read.value == null -> NessieSpinner(label = t("Loading dashboard schedules…"))
        live.isEmpty() && done.isEmpty() ->
            NessieEmptyState(t("%@ has no triggers in this conversation yet.", agent.conversationLabel()))
    }
}

@Composable
private fun DashboardTriggerRow(
    session: PageSession, trigger: JSONObject, completed: Boolean, mailboxes: TriggerMailboxes,
) {
    // Only an email or arrival watch has a page a reader who cannot manage it may open.
    val opens = TriggerFacts.isWatch(trigger) || TriggerFacts.isEmailReceived(trigger)
    ConversationTriggerRow(
        session, trigger, activity = null, readOnly = true, marksPrivate = false, completed = completed,
        mailboxes = mailboxes,
        onOpen = if (opens) ({ session.open("/admin/automations/triggers/${segment(trigger.id)}") }) else null,
    )
}
