package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

internal enum class TriggerReader { Manager, Personal, Participant }
internal data class TriggerAccess(val reader: TriggerReader?, val sources: Boolean, val emailSetup: Boolean = false) {
    val available get() = reader != null || sources
}

internal fun triggerAccess(
    admin: Boolean, system: Boolean, personal: Boolean, directThread: Boolean, dashboard: Boolean,
): TriggerAccess {
    val reader = when {
        dashboard -> null
        admin -> TriggerReader.Manager.takeIf { !system || personal || !directThread }
        personal -> TriggerReader.Personal
        directThread -> TriggerReader.Participant
        else -> null
    }
    return TriggerAccess(reader, directThread && !dashboard)
}

internal fun selectedConversationTab(requested: String, tabs: List<String>, reply: Boolean): String =
    requested.takeIf { !reply && it != "conversations" && it in tabs } ?: "messages"

internal fun canStartTrigger(status: String, type: String, sentry: Boolean) = status == "active" &&
    (type in setOf("scheduled", "interval", "manual") || type == "webhook" && !sentry)

private fun JSONObject.inConversation(thread: String) =
    segment(id).isNotEmpty() && (thread.isEmpty() || text("targetThreadId") == thread)

internal fun completedTriggerId(entry: JSONObject) = entry.obj("trigger").id

@Composable
internal fun ConversationTriggers(
    session: PageSession, route: ConversationRoute, agent: JSONObject, actions: PageActions,
    move: ConversationMove?, access: TriggerAccess, channel: JSONObject,
) {
    val t = session.copy
    val thread = route.thread
    val path = "/api/v1/workflows/agents/${segment(agent.id)}/triggers"
    val name = agent.conversationLabel()
    val identity = Triple(path, thread, access)
    val read = readPage(identity, actions.version) {
        if (access.reader == null) emptyList() else try {
            session.page("$path?state=live").rows("data").filter { !it.optBoolean("done") && it.inConversation(thread) }
        } catch (failure: PageFailure) {
            if (access.reader != TriggerReader.Participant || failure.code !in setOf("HTTP_403", "HTTP_404")) throw failure
            emptyList()
        }
    }
    val (history, pages) = key(identity) {
        pagedFeed(false, actions, ::completedTriggerId) { cursor ->
            if (access.reader == null) return@pagedFeed Feed(emptyList(), null, 0)
            try {
                val data = session.page(conversationQuery("$path/done", "limit" to "15",
                    "threadId" to thread, "cursor" to cursor.orEmpty()))
                // Each entry is the trigger and how its run ended.
                val rows = data.rows("data").filter { entry ->
                    val trigger = entry.optJSONObject("trigger")
                    trigger != null && trigger.optBoolean("done") && trigger.inConversation(thread)
                }
                Feed(rows, conversationNext(data).ifBlank { null }, 0)
            } catch (failure: PageFailure) {
                if (access.reader != TriggerReader.Participant || failure.code !in setOf("HTTP_403", "HTTP_404")) throw failure
                Feed(emptyList(), null, 0)
            }
        }
    }
    val sources = readPage(identity, actions.version) {
        if (!access.sources || thread.isEmpty()) emptyList() else try {
            session.page("/api/v1/agents/threads/${segment(thread)}/sources").rows("data")
                .filter { it.text("threadId") == thread && it.id.isNotEmpty() }
        } catch (failure: PageFailure) {
            if (failure.code != "HTTP_404") throw failure
            emptyList()
        }
    }
    // What the runs are doing, as the web reads it beside the list (`useAgentTriggerActivity`): again every three
    // seconds while one runs and every thirty otherwise, for a reader the server answers.
    var tick by remember(identity) { mutableIntStateOf(0) }
    var answered by remember(identity) { mutableStateOf(true) }
    val presented = LocalPagePresented.current
    val activity = readPage(identity, tick) {
        if (access.reader == null || !answered) emptyList() else try {
            // Faster than the cache's fresh window, so it asks the server each time.
            withContext(PageReadMode(forceNetwork = true)) { session.page("$path/activity?state=live").rows("data") }
        } catch (failure: PageFailure) {
            // The server's no to a reader with no DM of theirs with the agent: the rows stand as they are.
            if (failure.code !in setOf("HTTP_403", "HTTP_404")) throw failure
            answered = false
            emptyList()
        }
    }
    val runs = activity.value.orEmpty()
    val running = runs.any { it.rows("running").isNotEmpty() }
    LaunchedEffect(identity, presented, running, answered) {
        while (presented && answered) {
            delay(if (running) 3_000 else 30_000)
            tick++
        }
    }
    // A private trigger among a team's says so; on a private agent and a Personal Assistant every trigger is private.
    val marksPrivate = agent.text("agentKind") != "personal_assistant" && agent.text("visibility") != "private"
    val live = read.value.orEmpty()
    val completed = pages.page.items
    val ids = (live + completed.map { it.obj("trigger") }).mapTo(mutableSetOf()) { it.id }
    val other = sources.value.orEmpty().filter { ids.add(it.id) }
    if (access.emailSetup) {
        var settingUp by remember(identity) { mutableStateOf(false) }
        NessieButton(t("Set up email triggers"), { settingUp = true },
            icon = NessieIconName.Mail, variant = NessieButtonVariant.Plain, fullWidth = true)
        if (settingUp) {
            val own = channel.text("type") == "dm" && !channel.optBoolean("isGroupDm")
            val place = EmailSetupPlace(agent.id, route.channel, thread, own,
                own && thread != channel.text("defaultThreadId"))
            ConversationEmailSetup(session, place, name, close = { settingUp = false }, saved = actions::refresh)
        }
    }
    if (move?.offered == true) NessieButton(t("conversation.moveUpdates"), move.send, enabled = !move.busy)
    val readOnly = access.reader != TriggerReader.Manager
    val mailboxes = rememberTriggerMailboxes(session, agent.id, live, actions)
    for (trigger in live) key(trigger.id) {
        val opens = access.reader == TriggerReader.Manager || access.reader == TriggerReader.Participant ||
            access.reader == TriggerReader.Personal && (TriggerFacts.isWatch(trigger) || TriggerFacts.isEmailReceived(trigger))
        ConversationTriggerRow(
            session, trigger, runs.firstOrNull { it.text("triggerId") == trigger.id }, readOnly, marksPrivate,
            mailboxes = mailboxes,
            onOpen = if (opens) ({ session.open("/admin/automations/triggers/${segment(trigger.id)}") }) else null,
        )
        if (access.reader == TriggerReader.Manager) TriggerControls(session, trigger, actions, agent)
    }
    if (completed.isNotEmpty() || pages.page.next != null) NessieSection(title = t("Completed")) {
        for (entry in completed) key(completedTriggerId(entry)) {
            val trigger = entry.obj("trigger")
            val opens = access.reader != null && (access.reader != TriggerReader.Personal ||
                TriggerFacts.isWatch(trigger) || TriggerFacts.isEmailReceived(trigger))
            ConversationTriggerRow(
                session, trigger, JSONObject().put("lastOutcome", entry.opt("lastOutcome") ?: JSONObject.NULL), readOnly,
                marksPrivate, completed = true,
                onOpen = if (opens) ({ session.open("/admin/automations/triggers/${segment(trigger.id)}") }) else null,
            )
        }
        pages.page.next?.let { next ->
            NessieLoadMore(if (history.loading) NessiePagingState.Loading else NessiePagingState.More,
                { pages.cursor = next }, title = t("Load more"))
        }
    }
    if (other.isNotEmpty()) NessieSection(title = t("conversation.otherSources")) {
        for (source in other) {
            val kind = source.text("kind")
            val label = conversationSourceTitle(t, kind, t("Trigger"))
            val title = source.text("name")
            NessieListRow(title.ifEmpty { label }, subtitle = label.takeIf { title.isNotEmpty() },
                leading = conversationSourceIcon(kind)?.let { NessieRowLeading.Icon(it) })
        }
    }
    val reads = listOf(read, history, sources)
    if (reads.any { it.loading }) NessieSpinner(label = t("Loading…"))
    else if (reads.any { it.failed }) NessieErrorState(t("Try again"), onRetry = actions::refresh)
    else if (live.isEmpty() && completed.isEmpty() && other.isEmpty() && pages.page.next == null) {
        NessieEmptyState(t("%@ has no triggers in this conversation yet.", name))
    }
}

/** What somebody who manages the agent can do from the row: start it, and pause or resume it. */
@Composable
private fun TriggerControls(
    session: PageSession, trigger: JSONObject, actions: PageActions, agent: JSONObject,
) {
    val t = session.copy
    val id = segment(trigger.id)
    val base = "/api/v1/workflows/triggers/$id"
    val type = trigger.text("type")
    val status = trigger.text("status")
    val config = trigger.obj("config")
    val navigate = { session.open("/admin/automations/triggers/$id") }
    if (TriggerFacts.managedName(trigger, session.triggerSpeech()) != null) return
    // A watch that has arrived or ended has nothing left to pause, as on the web.
    val settled = TriggerFacts.isSettledWatch(trigger)
    if (canStartTrigger(status, type, !config.isNull("sentry"))) {
        var request by remember(id) { mutableStateOf(UUID.randomUUID().toString()) }
        NessieButton(t("Run now"), {
            actions.submit(id, t("Try again")) {
                session.post("$base/fire", JSONObject().put("dedupeKey", request)
                    .put("payload", JSONObject().put("agentId", agent.id).put("triggerType", type))
                    .put("prompt", t("Run %@ from its schedule.", agent.conversationLabel())))
                request = UUID.randomUUID().toString()
                actions.refresh()
            }
        }, enabled = actions.busy == null)
    }
    if (!settled && status == "needs_reauthorization") NessieLink(t("Reauthorise"), navigate)
    if (!settled && status in setOf("active", "paused", "error")) {
        val pause = status == "active"
        NessieButton(t(if (pause) "Pause" else "Resume"), {
            actions.submit(id, t("Try again")) {
                session.post(base + if (pause) "/pause" else "/resume", JSONObject())
                actions.refresh()
            }
        }, enabled = actions.busy == null)
    }
}
