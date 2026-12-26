package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import works.nessie.ui.NessieTone

/** The words a trigger is listed and headed by (`trigger-presentation.ts`). */
internal object AutoTriggerWords {
    fun type(session: AdminSession, trigger: AutoValue): String = when {
        TriggerFacts.isWatch(trigger.json) -> session.adminText("triggers.watch.type")
        TriggerFacts.isEmailReceived(trigger.json) -> session.adminText("triggers.emailReceived.label")
        else -> when (trigger["type"].text) {
            "manual" -> session.adminText("triggers.typeLabels.manual")
            "interval" -> session.adminText("triggers.typeLabels.interval")
            "webhook" -> session.adminText("triggers.typeLabels.webhook")
            "event" -> session.adminText("triggers.typeLabels.event")
            "ticket_changed" -> session.adminText("triggers.typeLabels.ticketChanged")
            "document_changed" -> session.adminText("triggers.typeLabels.documentChanged")
            else -> if (trigger["config"]["cron"].text.isEmpty()) session.adminText("triggers.typeLabels.oneOff")
                else session.adminText("triggers.typeLabels.cron")
        }
    }

    fun name(session: AdminSession, trigger: AutoValue): String {
        if (trigger["privateManualStart"].yes) return session.adminText("triggers.detail.privateManualStart")
        return TriggerFacts.managedName(trigger.json, session.page.triggerSpeech())
            ?: Auto.filled(trigger["name"].text) ?: type(session, trigger)
    }

    fun summary(session: AdminSession, trigger: AutoValue): String =
        TriggerFacts.summary(trigger.json, session.page.triggerSpeech())

    /** Why it stopped, only while it is stopped: an old reason would keep claiming it is broken. */
    fun health(session: AdminSession, trigger: AutoValue): String? {
        val stopped = trigger["status"].text == "error" || trigger["status"].text == "needs_reauthorization"
        if (!stopped && trigger["scheduledFailures"]["lastError"].text.isEmpty()) return null
        return TriggerFacts.health(trigger.json, session.page.triggerSpeech())
    }
}

/** What narrows the list of triggers. */
private data class AutoTriggerFilter(
    val status: String, val type: String, val agent: String, val project: String, val search: String,
) {
    companion object {
        private val STATES = listOf("active", "paused", "error", "done")
        private val TYPES =
            listOf("manual", "scheduled", "interval", "webhook", "event", "ticket_changed", "document_changed")

        fun of(query: Map<String, String>) = AutoTriggerFilter(
            query["status"]?.takeIf { it in STATES } ?: "all", query["type"]?.takeIf { it in TYPES } ?: "all",
            query["agent"].orEmpty(), query["project"].orEmpty(), query["search"].orEmpty())
    }
}

/** The Triggers tab of Automations: every trigger the team's admins may open (`Automations.tsx`, Triggers). */
@Composable
internal fun AutoTriggers(session: AdminSession, tabs: AutoLines.() -> Unit) {
    val admin = session.viewer.isOwnerOrAdmin
    val list = remember { AutoPages() }
    val registry = remember { AutoTriggerRegistry(session) }
    var filter by remember(session.query) { mutableStateOf(AutoTriggerFilter.of(session.query)) }
    var search by remember(session.query) { mutableStateOf(session.query["search"].orEmpty()) }
    // An agent's own page sends a person here to add one by hand.
    var creating by remember { mutableStateOf(session.query["new"] == "1") }
    val path = if (!admin) null else list.path("/api/v1/workflows/triggers", "index" to "1",
        "status" to filter.status, "type" to filter.type, "agent" to filter.agent, "project" to filter.project,
        "search" to filter.search)
    val narrow = { next: AutoTriggerFilter ->
        filter = next
        list.reset()
    }
    AutoLoad { if (admin) registry.load() }
    AutoLoad(path) { list.load(session, path) }
    LaunchedEffect(search) {
        if (search != filter.search) {
            delay(300)
            narrow(filter.copy(search = search))
        }
    }
    val close: () -> Unit = { creating = false }
    val sheet = if (!creating || !admin) null else {
        // A list narrowed to one agent starts there; the person may still choose another.
        val target = if (filter.agent.isEmpty()) null else AutoTriggerTarget(filter.agent, locked = false)
        AutoSheet(session.adminText("triggers.editor.createTitle"), close = close) {
            AutoTriggerEditor(session, registry, null, target, close) { made ->
                creating = false
                session.open(Auto.trigger(made.id))
            }
        }
    }
    val refresh = suspend {
        list.load(session, path)
        if (admin) registry.load()
    }
    AutoScreen(session, session.adminText("triggers.automations.title"), sheet, refresh) {
        tabs()
        if (!admin) return@AutoScreen empty("denied", adminText("common.adminAccessRequired"))
        button("new-trigger", adminText("triggers.list.new"), primary = true) { creating = true }
        notice("description", adminText("triggers.list.description"))
        field("search", adminText("triggers.list.search"), search, limit = 512, verbatim = true,
            placeholder = adminText("triggers.list.searchPlaceholder")) { search = it }
        triggerFilters(filter, registry, narrow)
        if (pending(list, adminText("triggers.detail.loadFailed"))) return@AutoScreen
        if (list.rows.isEmpty()) {
            empty("empty", if ((list.total ?: 0) > 0) adminText("triggers.list.noMatches")
                else adminText("triggers.list.empty"))
        }
        for (trigger in list.rows) triggerRow(trigger, registry)
        pager(list)
    }
}

private fun AutoLines.triggerFilters(
    now: AutoTriggerFilter, registry: AutoTriggerRegistry, narrow: (AutoTriggerFilter) -> Unit,
) {
    select("status", adminText("triggers.list.filterByStatus"), now.status, listOf(
        "all" to adminText("triggers.status.all"), "active" to adminText("triggers.list.on"),
        "paused" to adminText("triggers.list.turnedOff"), "error" to adminText("triggers.status.error"),
        "done" to adminText("triggers.list.done"))) { narrow(now.copy(status = it)) }
    select("type", adminText("triggers.list.filterByType"), now.type, listOf(
        "all" to adminText("triggers.types.all"), "manual" to adminText("triggers.types.manual"),
        "scheduled" to adminText("triggers.types.schedule"), "interval" to adminText("triggers.types.interval"),
        "webhook" to adminText("triggers.types.webhook"), "event" to adminText("triggers.types.event"),
        "ticket_changed" to adminText("triggers.types.ticketChange"),
        "document_changed" to adminText("triggers.types.documentChange"))) { narrow(now.copy(type = it)) }
    select("agent", adminText("triggers.list.filterByAgent"), now.agent,
        autoChoices(registry.agents, adminText("triggers.list.allAgents"))) { narrow(now.copy(agent = it)) }
    select("project", adminText("triggers.list.filterByProject"), now.project,
        autoChoices(registry.projects, adminText("triggers.list.allProjects"))) { narrow(now.copy(project = it)) }
}

private fun AutoLines.triggerRow(trigger: AutoValue, registry: AutoTriggerRegistry) {
    val speech = session.page.triggerSpeech()
    val manual = trigger["privateManualStart"].yes
    val last = stamp(trigger["lastFiredAt"].text)
    val next = trigger["nextRunAt"].text
    val moment = when {
        manual -> last
        trigger["done"].yes -> adminText("triggers.table.lastRan") + " " + last
        trigger["status"].text == "active" && next.isNotEmpty() ->
            adminText("triggers.table.nextRun") + " " + relative(next)
        else -> null
    }
    val meta = if (manual) adminText("statusSentences.delivery.delivered.label") else Auto.joined(
        AutoTriggerWords.type(session, trigger), TriggerFacts.state(trigger.json, speech).label,
        if (trigger["visibility"].text == "private") adminText("triggers.visibility.private")
        else adminText("triggers.visibility.team"))
    val detail = Auto.joined(
        registry.target(trigger), if (manual) null else AutoTriggerWords.summary(session, trigger), moment,
        AutoTriggerWords.health(session, trigger), TriggerFacts.failures(trigger.json, speech), separator = "\n")
    row(trigger.id, AutoTriggerWords.name(session, trigger), detail, meta) {
        session.open(Auto.trigger(trigger.id))
    }
}

/** The trigger editor opened on the folder or page a person chose in Documents (`DocumentTriggerCreate.tsx`). */
@Composable
internal fun AutoDocumentTrigger(session: AdminSession, spaceId: String, pageId: String) {
    val page = remember(pageId) { AutoQuery() }
    val access = remember(spaceId) { AutoQuery() }
    val registry = remember { AutoTriggerRegistry(session) }
    AutoLoad(spaceId, pageId) {
        coroutineScope {
            launch { page.load(session, "/api/v1/knowledge/pages/" + segment(pageId)) }
            launch {
                access.load(session, "/api/v1/knowledge/spaces/" + segment(spaceId) + "/document-triggers?pageIds=")
            }
            launch { registry.load() }
        }
    }
    val answer = access.data
    val project = if (answer?.get("viewerCanCreateTriggers")?.yes == true) answer["projectId"].text else ""
    val chosen = page.data
    val start = remember(registry.loaded, project, chosen) {
        if (!registry.loaded || project.isEmpty() || chosen == null) null
        else documentStart(session, registry, project, chosen)
    }
    AdminScreen(session.page, session.adminText("triggers.editor.createTitle")) {
        if (start != null) {
            AutoTriggerEditor(session, start.first, null, start.second, { session.back() }) {
                session.open(Auto.trigger(it.id))
            }
        } else {
            AutoItems(session.autoLines {
                val failed = adminText("triggers.detail.loadFailed")
                when {
                    pending(page, failed, "page-") || pending(access, failed, "access-") -> Unit
                    project.isEmpty() -> empty("denied", adminText("common.adminAccessRequired"))
                    registry.failed -> {
                        notice("error", failed, NessieTone.Danger)
                        button("retry", adminText("common.retry")) { autoLaunch { registry.load() } }
                    }
                    registry.loaded -> empty("no-agents", adminText("triggers.meta.noAgents"))
                    else -> loading("loading")
                }
            })
        }
    }
}

/** Whom the editor offers for a document of [project], and what it starts with. Null: there is no agent to wake. */
private fun documentStart(
    session: AdminSession, registry: AutoTriggerRegistry, project: String, page: AutoValue,
): Pair<AutoTriggerRegistry, AutoTriggerTarget>? {
    val channels = registry.channels.filter { it["projectId"].text == project }
    val rooms = channels.filter { AutoTriggerRegistry.isProjectRoom(it) }.map { it.id }
    // The agents already in one of the project's rooms, or every agent when none is.
    val ready = registry.agents.filter { agent -> agent["channelIds"].strings.any { it in rooms } }
    val offered = ready.ifEmpty { registry.agents }
    val agent = offered.firstOrNull() ?: return null
    val bound = agent["channelIds"].strings
    val folder = page["kind"].text == "folder"
    val title = page["title"].text
    val name = if (folder) session.adminText("knowledgeFinder.reviewChangesInFolder", "title" to title)
        else session.adminText("knowledgeFinder.reviewChangesToDocument", "title" to title)
    val form = AutoDocumentForm(page["spaceId"].text, if (folder) page.id else "",
        if (folder) emptyList() else listOf(page.id))
    val target = AutoTriggerTarget(agent.id, channelId = rooms.firstOrNull { it in bound }.orEmpty(), name = name,
        document = form, locked = false)
    return registry.narrowed(offered, channels) to target
}
