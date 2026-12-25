package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

/** The four ways an agent wakes. */
internal enum class AdminAgentTriggerGroup(val kinds: Set<String>, val icon: NessieIconName) {
    Time(setOf("scheduled", "interval"), NessieIconName.CalendarClock),
    Event(setOf("event", "ticket_changed", "document_changed"), NessieIconName.Zap),
    Webhook(setOf("webhook"), NessieIconName.Link),
    Manual(setOf("manual"), NessieIconName.Play);

    fun title(session: AdminSession): String = when (this) {
        Time -> session.adminText("agents.triggers.groups.time.title")
        Event -> session.adminText("agents.triggers.groups.event.title")
        Webhook -> session.adminText("agents.triggers.groups.webhook.title")
        Manual -> session.adminText("agents.triggers.groups.manual.title")
    }

    fun about(session: AdminSession): String = when (this) {
        Time -> session.adminText("agents.triggers.groups.time.description")
        Event -> session.adminText("agents.triggers.groups.event.description")
        Webhook -> session.adminText("agents.triggers.groups.webhook.description")
        Manual -> session.adminText("agents.triggers.groups.manual.description")
    }
}

private fun AdminSession.openTrigger(id: String) = open("/admin/automations/triggers/" + segment(id))

/** Whether this reader may open every trigger's own page. */
private fun opensTriggers(session: AdminSession, agent: AdminAgentRecord): Boolean =
    session.viewer.isOwnerOrAdmin || !agent.isAssistant

/** A mailbox or form in Clients that wakes the agent, which is set up there. */
@Composable
internal fun AdminAgentClientRow(session: AdminSession, source: JSONObject) {
    val receives = source.optBoolean("receivesInbox")
    val settings = source.text("settingsUrl")
    val trigger = source.text("triggerId")
    val blocked = if (source.text("status") == "read_only") session.adminText("triggers.emailReceived.readOnly")
    else session.adminText("triggers.emailReceived.sourceBlocked")
    val manage = NessieMenuItem(
        session.adminText("triggers.emailReceived.managedInClients"), icon = NessieIconName.Settings,
    ) { session.follow(settings) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        NessieListRow(
            source.text("label"), Modifier.weight(1f),
            subtitle = agentJoined(
                session.adminText("triggers.emailReceived.sourceDraft"), if (receives) null else blocked,
                separator = "\n",
            ),
            meta = if (receives) session.adminText("triggers.emailReceived.sourceActive")
            else session.adminText("triggers.emailReceived.sourceInactive"),
            leading = NessieRowLeading.Icon(NessieIconName.Mail), accessory = NessieRowAccessory.Chevron,
            subtitleLines = 6,
            onClick = { if (trigger.isEmpty()) session.follow(settings) else session.openTrigger(trigger) },
        )
        NessieMoreButton(listOf(listOf(manage)))
    }
}

@Composable
internal fun AdminAgentTriggerRow(
    session: AdminSession, agent: AdminAgentRecord, trigger: JSONObject, group: AdminAgentTriggerGroup,
    activity: JSONObject?, actions: AdminAgentActions,
) {
    val speech = session.page.triggerSpeech()
    val summary = TriggerFacts.summary(trigger, speech)
    val name = TriggerFacts.managedName(trigger, speech) ?: trigger.text("name").ifEmpty { summary }
    val admin = session.viewer.isOwnerOrAdmin
    val prompt = trigger.obj("config").text("prompt")
    val troubled = trigger.text("status") in setOf("error", "needs_reauthorization") ||
        trigger.obj("scheduledFailures").text("lastError").isNotEmpty()
    val next = session.agentWords.date(trigger.text("nextRunAt"))
    val last = session.agentWords.date(trigger.text("lastFiredAt"))
    val follows = opensTriggers(session, agent) || TriggerFacts.isEmailReceived(trigger) ||
        TriggerFacts.isWatch(trigger)
    val items = if (admin) triggerMenu(session, agent, trigger, actions) else emptyList()
    Row(verticalAlignment = Alignment.CenterVertically) {
        NessieListRow(
            name, Modifier.weight(1f),
            subtitle = agentJoined(
                summary.takeIf { it != name },
                if (admin || prompt.isEmpty()) trigger.text("description") else prompt,
                if (troubled) TriggerFacts.health(trigger, speech) else null,
                if (next.isEmpty()) null else session.adminText("agents.triggers.nextRun", "time" to next),
                if (last.isEmpty()) null else session.adminText("agents.triggers.lastRun", "time" to last),
                TriggerFacts.failures(trigger, speech), separator = "\n",
            ),
            meta = agentJoined(
                TriggerFacts.state(trigger, speech).label, audience(session, agent, trigger),
                TriggerFacts.runState(activity, speech)?.label,
            ),
            leading = NessieRowLeading.Icon(group.icon),
            accessory = if (follows) NessieRowAccessory.Chevron else null, subtitleLines = 10,
            onClick = if (follows) ({ session.openTrigger(trigger.id) }) else null,
        )
        if (items.isNotEmpty()) NessieMoreButton(listOf(items))
    }
}

/** A run that was only for once, and is over. */
@Composable
internal fun AdminAgentRanRow(session: AdminSession, agent: AdminAgentRecord, row: JSONObject) {
    val speech = session.page.triggerSpeech()
    val trigger = row.obj("trigger")
    val opens = opensTriggers(session, agent)
    NessieListRow(
        trigger.text("name").ifEmpty { TriggerFacts.summary(trigger, speech) },
        subtitle = session.agentWords.date(trigger.text("lastFiredAt"))
            .ifEmpty { session.adminText("agents.triggers.done.didNotRun") },
        meta = agentJoined(TriggerFacts.runState(row, speech)?.label, audience(session, agent, trigger)),
        leading = NessieRowLeading.Icon(NessieIconName.History),
        accessory = if (opens) NessieRowAccessory.Chevron else null,
        onClick = if (opens) ({ session.openTrigger(trigger.id) }) else null,
    )
}

private fun audience(session: AdminSession, agent: AdminAgentRecord, trigger: JSONObject): String? = when {
    agent.isAssistant || agent.isPrivate -> null
    trigger.text("visibility") == "private" -> session.adminText("triggers.visibility.private")
    else -> session.adminText("triggers.visibility.team")
}

private fun triggerMenu(
    session: AdminSession, agent: AdminAgentRecord, trigger: JSONObject, actions: AdminAgentActions,
): List<NessieMenuItem> {
    if (trigger.obj("config").agentHolds("managedMailSource")) return emptyList()
    val idle = actions.busy == null
    val path = "/api/v1/workflows/triggers/" + segment(trigger.id)
    val change: (String, String) -> Unit = { verb, failure ->
        actions.run(trigger.id, failure) {
            session.post("$path/$verb")
            actions.refresh()
        }
    }
    val fire = NessieMenuItem(
        session.adminText("triggers.detail.runNow"), icon = NessieIconName.Play, enabled = idle,
    ) {
        actions.run(trigger.id, session.adminText("agents.triggers.fireFailed")) {
            val payload = mapOf("agentId" to agent.id, "triggerType" to trigger.text("type"))
            val prompt = session.adminText("agents.triggers.runPrompt", "name" to agent.name)
            session.post("$path/fire", agentBody("payload" to payload, "prompt" to prompt))
            actions.refresh()
        }
    }
    val turn = when (trigger.text("status")) {
        "needs_reauthorization" -> NessieMenuItem(
            session.adminText("agents.triggers.reauthorize"), icon = NessieIconName.Key, enabled = idle,
        ) { change("reauthorize", session.adminText("agents.triggers.reauthorizeFailed")) }
        "paused", "error" -> NessieMenuItem(
            session.adminText("agents.triggers.resume"), icon = NessieIconName.Play, enabled = idle,
        ) { change("resume", session.adminText("agents.triggers.resumeFailed")) }
        "active" -> NessieMenuItem(
            session.adminText("agents.triggers.pause"), icon = NessieIconName.Pause, enabled = idle,
        ) { change("pause", session.adminText("agents.triggers.pauseFailed")) }
        else -> null
    }
    return listOfNotNull(fire.takeIf { canRun(trigger) }, turn?.takeIf { canPause(trigger) })
}

/** Only a trigger that needs nothing but a start can be run by hand. */
private fun canRun(trigger: JSONObject): Boolean {
    val config = trigger.obj("config")
    val type = trigger.text("type")
    return when {
        trigger.optBoolean("done") || TriggerFacts.isWatch(trigger) -> false
        trigger.text("status") != "active" || type == "ticket_changed" || type == "document_changed" -> false
        type == "event" && config.text("event").isNotEmpty() -> false
        TriggerFacts.isEmailReceived(trigger) -> false
        else -> listOf("sentry", "repositorySource", "untrustedInput").none { config.agentHolds(it) }
    }
}

/** A repository's webhook starts and stops only once the repository has answered it. */
private fun canPause(trigger: JSONObject): Boolean {
    if (TriggerFacts.isSettledWatch(trigger)) return false
    val source = trigger.obj("config").optJSONObject("repositorySource") ?: return true
    val hook = source.text("hookId")
    val callback = source.text("callbackId")
    return hook.isNotEmpty() && (source.optJSONArray("subscribed")?.length() ?: 0) > 0 &&
        source.agentHolds("proof") && source.opt("proofGeneration") == source.opt("generation") &&
        source.text("proofHookId") == hook && callback.isNotEmpty() &&
        source.text("proofCallbackId") == callback && !source.optBoolean("needsRepair") &&
        !source.agentHolds("pendingInstall") && !source.agentHolds("setupUntil")
}
