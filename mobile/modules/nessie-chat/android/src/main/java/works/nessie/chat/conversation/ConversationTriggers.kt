package works.nessie.chat

import androidx.compose.runtime.*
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

private fun PageCopy.triggerTimes(trigger: JSONObject): String = buildList {
    if (trigger.text("status") == "active" && trigger.text("nextRunAt").isNotEmpty()) {
        add(invoke("Next run: %@", date(trigger.text("nextRunAt"))))
    }
    val last = trigger.text("lastFiredAt")
    add(if (last.isEmpty()) invoke("It has not run yet.") else invoke("Last ran %@", date(last)))
}.joinToString(" · ")

@Composable
internal fun ConversationTriggers(
    session: PageSession, route: ConversationRoute, agent: JSONObject, actions: PageActions,
    move: ConversationMove?, access: TriggerAccess,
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
        pagedFeed(false, actions) { cursor ->
            if (access.reader == null) return@pagedFeed Feed(emptyList(), null, 0)
            try {
                val data = session.page(conversationQuery("$path/done", "limit" to "15",
                    "threadId" to thread, "cursor" to cursor.orEmpty()))
                val rows = data.rows("data").map { it.obj("trigger") }
                    .filter { it.optBoolean("done") && it.inConversation(thread) }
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
    val live = read.value.orEmpty()
    val completed = pages.page.items
    val ids = (live + completed).mapTo(mutableSetOf()) { it.id }
    val other = sources.value.orEmpty().filter { ids.add(it.id) }
    if (access.emailSetup) NessieButton(t("Set up email triggers"), {
        session.emit("present-web", route.threadPath + "?tab=triggers")
    }, icon = NessieIconName.Mail, variant = NessieButtonVariant.Plain, fullWidth = true)
    if (move?.offered == true) NessieButton(t("conversation.moveUpdates"), move.send, enabled = !move.busy)
    for (trigger in live) key(trigger.id) {
        TriggerRow(session, trigger, access, actions, agent, false)
    }
    if (completed.isNotEmpty() || pages.page.next != null) NessieSection(title = t("Completed")) {
        for (trigger in completed) key(trigger.id) {
            TriggerRow(session, trigger, access, actions, agent, true)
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

@Composable
private fun TriggerRow(
    session: PageSession, trigger: JSONObject, access: TriggerAccess, actions: PageActions,
    agent: JSONObject, completed: Boolean,
) {
    val t = session.copy
    val id = segment(trigger.id)
    val base = "/api/v1/workflows/triggers/$id"
    val type = trigger.text("type")
    val status = trigger.text("status")
    val config = trigger.obj("config")
    val manager = access.reader == TriggerReader.Manager
    val opens = manager || access.reader == TriggerReader.Participant ||
        access.reader == TriggerReader.Personal && (!trigger.isNull("watchState") ||
            type == "event" && config.cardStrings("events") == listOf("comms.email.received"))
    val navigate = { session.open("/admin/automations/triggers/$id") }
    val label = trigger.text("name").ifBlank { trigger.text("description").ifBlank { t("Trigger") } }
    val state = when (status) {
        "paused" -> "Paused"
        "error" -> "Failed"
        "needs_reauthorization" -> "Reauthorise"
        else -> "Active"
    }
    NessieListRow(label, subtitle = t.triggerTimes(trigger), meta = if (completed) null else t(state),
        accessory = NessieRowAccessory.Chevron.takeIf { opens }, onClick = navigate.takeIf { opens })
    if (!manager || completed) return
    val detail = trigger.text("healthDetail")
    if (detail.isNotBlank() && status in setOf("error", "needs_reauthorization")) NessieNotice(detail, tone = NessieTone.Danger)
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
    if (status == "needs_reauthorization") NessieLink(t("Reauthorise"), navigate)
    if (status in setOf("active", "paused", "error")) {
        val pause = status == "active"
        NessieButton(t(if (pause) "Pause" else "Resume"), {
            actions.submit(id, t("Try again")) {
                session.post(base + if (pause) "/pause" else "/resume", JSONObject())
                actions.refresh()
            }
        }, enabled = actions.busy == null)
    }
}
