package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.remember
import kotlinx.coroutines.delay
import works.nessie.ui.NessieTone
import java.util.Date

/** Makes a trigger, or edits a saved one that saves as it changes (`TriggerEditor.tsx`). It is a sheet's content. */
@Composable
internal fun AutoTriggerEditor(
    session: AdminSession, registry: AutoTriggerRegistry, trigger: AutoValue?, target: AutoTriggerTarget?,
    close: () -> Unit, saved: (AutoValue) -> Unit,
) {
    val model = remember { AutoTriggerModel(session, registry, trigger, target) }
    SideEffect {
        model.close = close
        model.finished = saved
    }
    LaunchedEffect(registry.loaded) { model.begin() }
    AutoTriggerReads(model)
    // A typed secret never outlives the time the editor is on screen, and a typed change is not lost with it.
    val visible = visibleReadKey()
    DisposableEffect(visible) {
        onDispose {
            model.secret = ""
            model.saver.flush()
        }
    }
    AutoItems(session.autoLines {
        when {
            model.ready -> triggerEditor(model, close)
            registry.failed -> {
                notice("error", adminText("common.forms.actionFailed"), NessieTone.Danger)
                button("retry", adminText("common.retry")) { autoLaunch { registry.load() } }
            }
            else -> loading("loading")
        }
    })
}

/** Reads what the form's present choices need, each when its address changes. */
@Composable
private fun AutoTriggerReads(model: AutoTriggerModel) {
    @Composable
    fun Read(query: AutoQuery, path: String?) = AutoLoad(path) {
        query.load(model.session, path)
        model.settle()
    }
    Read(model.boards, model.boardsPath)
    Read(model.types, model.typesPath)
    Read(model.sources, model.sourcesPath)
    Read(model.endpoints, model.endpointsPath)
    Read(model.spaces, model.spacesPath)
    Read(model.space, model.spacePath)
    Read(model.pages, model.pagesPath)
    Read(model.mailboxes, model.mailboxesPath)
    Read(model.mailRouting, model.mailRoutingPath)
    Read(model.tools, model.toolsPath)
    Read(model.rules, model.rulesPath)
    Read(model.epic, model.epicPath)
    val epics = model.epicsPath
    AutoLoad(epics) {
        // A person is still typing.
        if (epics != null) delay(250)
        model.epics.load(model.session, epics)
    }
}

/** The whole sheet: who and what, then what the type needs, then how it is saved. */
private fun AutoLines.triggerEditor(model: AutoTriggerModel, close: () -> Unit) {
    val form = model.form
    val route = model.epicRoute?.let { index -> model.route(index)?.let { index to it } }
    if (form.type == "webhook" && form.webhook.source == "sentry" && route != null) {
        return epicPicker(model, route.first, route.second["epicId"].text)
    }
    head(model)
    when (form.type) {
        "webhook" -> webhookFields(model)
        "ticket_changed" -> ticketFields(model)
        "document_changed" -> documentFields(model)
        "event" -> eventFields(model)
        "scheduled", "interval" -> scheduleFields(model)
    }
    foot(model, close)
}

/** A server refusal, beside the field it names. */
internal fun AutoLines.refused(model: AutoTriggerModel, field: String) {
    model.errors[field]?.let { notice("error-$field", it, NessieTone.Danger) }
}

/** Records as a select offers them, after the line that chooses none. */
internal fun autoChoices(rows: List<AutoValue>, none: String? = null, unnamed: String = ""):
    List<Pair<String, String>> =
    listOfNotNull(none?.let { "" to it }) + rows.map { it.id to it["name"].text.ifEmpty { unnamed } }

// MARK: Who and what

private fun AutoLines.typeName(model: AutoTriggerModel): String = when (model.form.type) {
    "manual" -> adminText("triggers.typeLabels.manual")
    "scheduled" -> if (model.form.repeats) adminText("triggers.typeLabels.cron")
        else adminText("triggers.typeLabels.oneOff")
    "interval" -> adminText("triggers.typeLabels.interval")
    "webhook" -> adminText("triggers.typeLabels.webhook")
    "ticket_changed" -> adminText("triggers.typeLabels.ticketChanged")
    "document_changed" -> adminText("triggers.typeLabels.documentChanged")
    else -> if (model.isEmail) adminText("triggers.emailReceived.label") else adminText("triggers.typeLabels.event")
}

private fun AutoLines.typeChoices(model: AutoTriggerModel): List<Triple<String, String, String>> = listOfNotNull(
    Triple("manual", adminText("triggers.types.manual"), adminText("triggers.picker.manual")),
    Triple("scheduled", adminText("triggers.types.schedule"), adminText("triggers.picker.schedule")),
    Triple("interval", adminText("triggers.types.interval"), adminText("triggers.picker.interval")),
    Triple("webhook", adminText("triggers.types.webhook"), adminText("triggers.picker.webhook")),
    Triple("event", adminText("triggers.types.event"), adminText("triggers.picker.event")),
    Triple("ticket_changed", adminText("triggers.types.ticketChange"), adminText("triggers.picker.ticketChange"))
        .takeIf { model.agent != null && !model.assistant },
    Triple("document_changed", adminText("triggers.types.documentChange"),
        adminText("triggers.picker.documentChange")).takeIf { model.agent != null && !model.assistant },
)

private fun AutoLines.intro(model: AutoTriggerModel): String {
    if (!model.creating) return adminText("triggers.editor.editDescription", "type" to typeName(model))
    val target = model.pinned ?: return adminText("triggers.editor.createDescription")
    val workflow = model.registry.installations.firstOrNull { it.id == target.installationId }
    val template = model.registry.templates.firstOrNull { it.id == workflow?.get("workflowTemplateId")?.text }
    val name = (if (target.agentId.isEmpty()) template else model.agent)?.get("name")?.text.orEmpty()
    return if (name.isEmpty()) adminText("triggers.editor.createDescription")
        else adminText("triggers.editor.createDescriptionFor", "name" to name)
}

private fun AutoLines.head(model: AutoTriggerModel) {
    val form = model.form
    notice("help", intro(model))
    if (!(model.creating && model.clientsEmail)) {
        field("name", adminText("triggers.meta.triggerName"), form.name, error = model.errors["name"],
            placeholder = adminText("triggers.meta.nameExample"), required = true) { text ->
            model.change(typed = true) { it.copy(name = text) }
        }
    }
    if (model.creating && model.target?.document == null) {
        val choices = typeChoices(model)
        select("type", adminText("triggers.picker.triggerType"), form.type,
            choices.map { it.first to it.second }) { type -> model.change { it.copy(type = type) } }
        choices.firstOrNull { it.first == form.type }?.let { notice("type-help", it.third) }
    } else {
        row("type", adminText("triggers.picker.triggerType"), typeName(model))
    }
    whom(model)
    if (!form.workflow) room(model)
    if (!model.visibilityIsChosen) return
    val visibility = model.visibility
    select("visibility", adminText("triggers.visibility.label"), visibility, listOf(
        "private" to adminText("triggers.visibility.private"), "team" to adminText("triggers.visibility.team"),
    )) { next -> model.change { it.copy(visibility = next) } }
    notice("access", when {
        visibility == "private" -> adminText("triggers.visibility.privateHelp")
        form.type == "manual" -> adminText("triggers.visibility.teamManualHelp")
        else -> adminText("triggers.visibility.teamHelp")
    })
}

private fun AutoLines.whom(model: AutoTriggerModel) {
    val form = model.form
    val registry = model.registry
    if (!model.creating) {
        val workflow = registry.installations.firstOrNull { it.id == form.installationId }
        val name = if (form.workflow) workflow?.let { registry.installationName(it) }
            else model.agent?.get("name")?.text
        return row("saved", adminText("triggers.facts.target"),
            Auto.filled(name) ?: adminText("triggers.meta.unknown"))
    }
    if (!model.targetPinned) {
        select("target", adminText("triggers.meta.targetKind"), if (form.workflow) "workflow" else "agent", listOf(
            "agent" to adminText("triggers.meta.agent"), "workflow" to adminText("triggers.meta.workflow"),
        )) { kind -> model.change { it.copy(workflow = kind == "workflow") } }
    }
    if (model.pinned != null) return
    if (form.workflow) {
        select("workflow", adminText("triggers.meta.workflow"), form.installationId,
            registry.installations.map { it.id to registry.installationName(it) },
            adminText("triggers.meta.noWorkflows")) { id -> model.change { it.copy(installationId = id) } }
    } else {
        select("agent", adminText("triggers.meta.agent"), form.agentId, model.eligibleAgents.map { agent ->
            val shown = if (agent["visibility"].text == "private") adminText("agents.visibility.private")
                else adminText("agents.visibility.shared")
            agent.id to agent["name"].text + " — " + shown
        }, adminText("triggers.meta.noAgents")) { id -> model.change { it.copy(agentId = id) } }
    }
}

private fun AutoLines.room(model: AutoTriggerModel) {
    if (model.ownsChannel || model.isEmail && (model.assistant || model.clientsEmail)) return
    val empty = when {
        !model.worksInProject -> adminText("triggers.meta.bindAgentChannel")
        model.privateTicket -> adminText("triggers.meta.privateHomeUnavailable")
        else -> adminText("triggers.meta.addAgentToPublicChannel")
    }
    val choices = model.channels.map { it.id to AutoTriggerRegistry.channelName(it) }.toMutableList()
    if (!model.creating && choices.none { it.first == model.form.channelId }) {
        choices.add(0, model.form.channelId to adminText("workflows.unavailableChannel"))
    }
    select("channel", adminText("triggers.meta.channel"), model.form.channelId, choices, empty) { id ->
        model.change { it.copy(channelId = id) }
    }
    val event = model.event
    if (model.worksInProject) {
        notice("channel-help", when {
            model.privateTicket -> adminText("triggers.meta.privateTicketHomeHint")
            event != null ->
                adminText("triggers.meta.internalEventChannelHint", "subject" to event.subject(session))
            model.form.type == "document_changed" -> adminText("triggers.meta.documentChannelHint")
            else -> adminText("triggers.meta.ticketChannelHint")
        })
    }
    refused(model, "targetChannelId")
}

// MARK: When

private val PRESETS = listOf("hourly" to "0 * * * *", "daily" to "0 9 * * *", "weekdays" to "0 9 * * 1-5",
    "weekly" to "0 9 * * 1", "monthly" to "0 9 1 * *")

/** Showing the picker sets nothing: a first or a last run is a person's to ask for. */
private fun AutoLines.moment(
    id: String, label: String, value: Date?, optional: Boolean, start: () -> Date,
    set: (Boolean, Date?) -> Unit,
) {
    if (value == null || optional) {
        toggle("use-$id", label, value != null) { set(false, if (value == null) start() else null) }
    }
    if (value != null) date(id, label, value) { set(true, it) }
}

private fun later(from: Date, hours: Int) = Date(from.time + hours * 3_600_000L)

private fun AutoLines.scheduleFields(model: AutoTriggerModel) {
    val form = model.form
    val nextRun = { typed: Boolean, next: Date? -> model.change(typed) { it.copy(nextRun = next) } }
    if (form.type == "scheduled") {
        if (model.creating) {
            select("schedule", adminText("triggers.fields.scheduleMode"), if (form.repeats) "cron" else "once", listOf(
                "once" to adminText("triggers.fields.oneOff"), "cron" to adminText("triggers.fields.cron"),
            )) { mode -> model.change { it.copy(repeats = mode == "cron") } }
        }
        if (!form.repeats) {
            return moment("run-at", adminText("triggers.fields.runAt"), form.nextRun, false,
                { later(Date(), 1) }, nextRun)
        }
        repeating(model)
    } else {
        field("minutes", adminText("triggers.fields.everyNMinutes"), form.minutes, verbatim = true) { text ->
            model.change(typed = true) { it.copy(minutes = text) }
        }
        moment("first-run", adminText("triggers.fields.firstRun"), form.nextRun, true, { later(Date(), 1) }, nextRun)
        moment("until", adminText("triggers.fields.stopAfter"), form.until, true,
            { later(form.nextRun ?: Date(), 24) }) { typed, next -> model.change(typed) { it.copy(until = next) } }
        notice("end-hint", adminText("triggers.fields.stopAfterHelp"))
    }
    toggle("rolling", adminText("triggers.summary.rolling"), form.rolling, adminText("triggers.fields.rollingHelp")) {
        model.change { it.copy(rolling = !it.rolling) }
    }
}

private fun AutoLines.repeating(model: AutoTriggerModel) {
    val form = model.form
    select("preset", adminText("triggers.fields.repeats"), form.cron, PRESETS.map { (name, cron) ->
        cron to word(Auto.adminKey("triggers.fields.presets." + name), name)
    }) { cron -> model.change { it.copy(cron = cron) } }
    val expression = form.cron.trim()
    notice("summary", if (expression.isEmpty()) adminText("triggers.fields.chooseRepeat") else {
        adminText("triggers.fields.runsSummary",
            "summary" to TriggerFacts.schedule(expression, null, session.page.triggerSpeech()))
    })
    field("cron", adminText("triggers.fields.timingExpression"), form.cron, verbatim = true,
        detail = adminText("triggers.fields.cronHelp")) { text ->
        model.change(typed = true) { it.copy(cron = text) }
    }
    field("zone", adminText("triggers.fields.timezone"), form.zone, verbatim = true,
        placeholder = "Europe/London") { text -> model.change(typed = true) { it.copy(zone = text) } }
}

// MARK: How it is saved

private fun AutoLines.foot(model: AutoTriggerModel, close: () -> Unit) {
    val form = model.form
    val creating = model.creating
    val repository = form.type == "webhook" && !form.workflow && form.webhook.source == "repository"
    if (model.reportsAlone) notice("where", adminText("triggers.editor.reportOwn"))
    if (repository) {
        if (AutoTriggerRegistry.isRepositoryRoom(model.channel) && form.agentId.isNotEmpty()) {
            button("setup", adminText("triggers.repository.open"), primary = true) {
                session.open("/channels/" + segment(form.channelId) + "?repositorySetup=" + Auto.query(form.agentId))
            }
        } else {
            notice("choose-channel", adminText("triggers.repository.chooseChannel"))
        }
    } else if (!(creating && model.isEmail)) {
        field("description", adminText("triggers.editor.description"), form.description, area = true,
            placeholder = adminText("triggers.editor.notesPlaceholder")) { text ->
            model.change(typed = true) { it.copy(description = text) }
        }
        toggle("enabled", adminText("triggers.editor.enabled"), form.enabled) {
            model.change { it.copy(enabled = !it.enabled) }
        }
    }
    val formError = model.formError
    if (formError != null && (creating || model.held)) notice("form-error", formError, NessieTone.Danger)
    val join = model.joinId
    if (join.isNotEmpty()) {
        button("join", adminText("triggers.emailReceived.openChannelToJoin")) {
            session.open("/channels/" + segment(join))
        }
    }
    if (!creating && !model.held) status(model.saver, formError)
    if (creating && !repository) {
        val needed = when (model.event?.name) {
            "board.issue_arrived" -> listOf("sourceId")
            "clients.support_triage" -> listOf("endpointId", "projectId", "boardId")
            else -> emptyList()
        }
        val incomplete = model.mailboxBlocked || needed.any { form.values[it].text.isEmpty() }
        val label = if (model.work.busy) adminText("triggers.editor.creating")
            else adminText("triggers.editor.createTrigger")
        button("create", label, primary = true, disabled = model.work.busy || incomplete) { model.create() }
    }
    button("close", if (creating) adminText("triggers.editor.cancel") else adminText("common.close"),
        disabled = creating && model.work.busy) {
        model.saver.flush()
        close()
    }
}
