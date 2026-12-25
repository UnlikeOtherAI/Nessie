package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import works.nessie.ui.NessieTone

/** One trigger: what it does, whom it may act for, what it did, and the changes an admin may make. */
@Composable
internal fun AutoTrigger(session: AdminSession, id: String) {
    val page = remember(session, id) { AutoTriggerPage(session, id) }
    page.Load()
    AutoScreen(session, page.title, page.sheet(), page::refresh) { page.lines(this) }
}

/** `TriggerDetail.tsx`, `useTriggerDetail`. */
private class AutoTriggerPage(private val session: AdminSession, private val id: String) {
    private sealed interface Panel {
        data object Edit : Panel
        data object Delete : Panel
        data object Secret : Panel
        data class Original(val delivery: String) : Panel
    }

    private val query = AutoQuery()
    private val history = AutoPages()
    private val registry = AutoTriggerRegistry(session)
    private val facts = AutoTriggerFacts()
    private val schedule = AutoSchedulePermission()
    private val consent = AutoReplyConsent()
    private val work = AutoWork()
    private var panel by mutableStateOf<Panel?>(null)
    private var actionError by mutableStateOf<String?>(null)
    private var fired by mutableStateOf(false)
    private var needsTakeOver by mutableStateOf(false)
    private val issuing = mutableStateOf(false)

    private val admin = session.viewer.isOwnerOrAdmin
    private val path = "/api/v1/workflows/triggers/" + segment(id)
    private val historyPath: String get() = history.path("$path/history")
    private val trigger: AutoValue? get() = query.data?.takeIf { it.id == id }
    private val agent: AutoValue? get() = registry.agent(trigger?.get("agentId")?.text.orEmpty())
    private val agentName: String get() =
        agent?.let { registry.agentName(it) } ?: trigger?.get("agentName")?.text.orEmpty()
    private val asksToReply: Boolean get() =
        AutoReplyConsent.asks(trigger?.let { AutoEmailForm.of(it) }, agent)

    private fun adminText(key: String, vararg values: Pair<String, Any?>) = session.adminText(key, *values)

    private fun readOnly(trigger: AutoValue): Boolean = !admin || trigger["privateManualStart"].yes ||
        trigger["repositoryFeedbackOnly"].yes || trigger["config"]["managedMailSource"].text.isNotEmpty() ||
        trigger["retiredAt"].text.isNotEmpty()

    @Composable
    fun Load() {
        val now = trigger
        val deliveries = historyPath
        val asks = asksToReply
        val inbox = now?.let { AutoReplyConsent.inbox(it, facts.mailboxes.data, agentName) }
        AutoLoad(path) { query.load(session, path) }
        AutoLoad { registry.load() }
        AutoLoad(deliveries) { history.load(session, deliveries) }
        AutoLoad(now, registry.loaded) { if (now != null) facts.load(session, now, registry) }
        AutoLoad(now?.id, asks) { if (now != null) consent.load(session, now, asks) }
        AutoLoad(inbox?.handover, inbox?.path) { consent.route(session, inbox) }
        AutoLoad(now?.get("type"), now?.get("visibility")) { if (now != null) schedule.watch(session, now) }
    }

    private suspend fun reload() {
        query.load(session, path)
        history.load(session, historyPath)
    }

    suspend fun refresh() {
        reload()
        registry.load()
    }

    // MARK: Lines

    val title: String get() {
        val now = trigger ?: return adminText("triggers.detail.trigger")
        if (now["repositoryFeedbackOnly"].yes) return adminText("triggers.repository.name")
        return AutoTriggerWords.name(session, now)
    }

    fun lines(lines: AutoLines): Unit = with(lines) {
        val now = trigger
        if (now != null) return@with page(this, now)
        val gone = (query.failure as? PageFailure)?.code == "HTTP_404"
        val failed = if (admin) adminText("triggers.detail.loadFailed") else adminText("triggers.detail.accessDenied")
        if (gone || !pending(query, failed)) empty("missing", adminText("triggers.detail.notFound"))
    }

    private fun page(lines: AutoLines, trigger: AutoValue): Unit = with(lines) {
        val locked = readOnly(trigger)
        val feedbackOnly = trigger["repositoryFeedbackOnly"].yes
        head(this, trigger, feedbackOnly)
        if (!locked) actions(this, trigger)
        if (!feedbackOnly) {
            Auto.filled(trigger["description"].text)?.let { notice("description", it) }
            facts.rows(this, trigger, registry, locked)
            Auto.filled(trigger["config"]["managedClientsEndpointId"].text)?.let { endpoint ->
                button("clients", adminText("triggers.emailReceived.managedInClients")) {
                    session.open("/comms/accounts/" + segment(endpoint))
                }
            }
            if (!trigger["config"]["repositorySource"].isNull) repository(this, trigger, locked)
            else if (trigger["type"].text == "webhook") webhook(this, trigger, locked)
            schedule.rows(this, trigger, agentName)
            consent.rows(this, trigger, facts.mailboxes, agentName, asksToReply)
        }
        heading("deliveries", adminText("triggers.facts.recentDeliveries"))
        if (pending(history, adminText("triggers.detail.loadFailed"), "deliveries-")) return@with
        if (history.rows.isEmpty()) empty("no-deliveries", adminText("triggers.facts.noDeliveries"))
        deliveries(history.rows, id) { panel = Panel.Original(it) }
        pager(history)
    }

    private fun head(lines: AutoLines, trigger: AutoValue, feedbackOnly: Boolean): Unit = with(lines) {
        val manual = trigger["privateManualStart"].yes
        if (!feedbackOnly) {
            val state = when {
                trigger["retiredAt"].text.isNotEmpty() -> adminText("triggers.detail.ticketTriggerRemoved")
                manual -> adminText("statusSentences.delivery.delivered.label")
                else -> TriggerFacts.state(trigger.json, session.page.triggerSpeech()).label
            }
            row("status", state, if (manual) adminText("triggers.detail.privateManualStartDescription")
                else AutoTriggerWords.type(session, trigger))
        }
        if (!admin && !manual && !feedbackOnly) notice("access", adminText("triggers.detail.readOnly"))
        val failures = trigger["scheduledFailures"]
        if (!failures.isNull) {
            notice("failures", adminText("triggers.circuit.count", "count" to failures["count"].count))
        }
        AutoTriggerWords.health(session, trigger)?.let { health ->
            notice("health", if (!failures["paused"].yes) health else {
                Auto.joined(adminText("triggers.circuit.paused"), health, adminText("triggers.circuit.resumeHelp"),
                    separator = "\n")
            }, NessieTone.Danger)
            if (needsTakeOver && canTakeOver(trigger)) {
                button("take-over", adminText("triggers.detail.takeOver"), disabled = work.busy) {
                    reauthorize(trigger, takeOver = true)
                }
            }
        }
        if (fired && !work.busy) notice("fired", adminText("triggers.detail.fired"), NessieTone.Success)
        actionError?.let { notice("error", it, NessieTone.Danger) }
    }

    private fun canTakeOver(trigger: AutoValue): Boolean =
        !readOnly(trigger) && trigger["agentId"].text.isNotEmpty() && trigger["visibility"].text == "team" &&
            trigger["status"].text == "needs_reauthorization"

    private fun actions(lines: AutoLines, trigger: AutoValue): Unit = with(lines) {
        val source = trigger["config"]["repositorySource"]
        val status = trigger["status"].text
        val unproved = !source.isNull && !AutoTriggerState.verified(source)
        if (AutoTriggerState.canRun(trigger)) {
            button("fire-trigger", if (work.running == "fire") adminText("triggers.detail.firing")
                else adminText("triggers.detail.runNow"), primary = true, disabled = work.busy) { fire(trigger) }
        }
        if (status == "needs_reauthorization") {
            button("reauthorize-trigger",
                if (work.running == "reauthorize") adminText("triggers.detail.reauthorizing")
                else adminText("triggers.detail.reauthorize"), disabled = work.busy) { reauthorize(trigger) }
        }
        // A done one-off, or a watch that has arrived or ended, has nothing to pause.
        if (!trigger["done"].yes && !TriggerFacts.isSettledWatch(trigger.json) && !unproved) {
            if (status == "paused" || status == "error") {
                button("resume-trigger", adminText("triggers.detail.resume"), disabled = work.busy) { resume() }
            } else if (status == "active") {
                button("pause-trigger", adminText("triggers.detail.pause"), disabled = work.busy) { pause() }
            }
        }
        // A watch is changed by asking the assistant; the editor has no form for it.
        if (source.isNull && !TriggerFacts.isWatch(trigger.json)) {
            button("edit-trigger", adminText("triggers.detail.edit"), disabled = work.busy) { panel = Panel.Edit }
        }
        button("delete-trigger", deleteWords(), danger = true, disabled = work.busy) { panel = Panel.Delete }
    }

    private fun deleteWords(): String =
        if (work.running == "delete") adminText("triggers.detail.deleting") else adminText("triggers.detail.delete")

    private fun repository(lines: AutoLines, trigger: AutoValue, locked: Boolean): Unit = with(lines) {
        val source = trigger["config"]["repositorySource"]
        if (source["needsRepair"].yes) {
            notice("repair-needed", adminText("triggers.repository.needsRepair"), NessieTone.Warning)
        }
        notice("coverage", adminText("triggers.repository.coverage"))
        notice("limit", adminText("triggers.repository.limit"))
        val project = source["projectId"].text
        val ticket = source["ticketId"].text
        if (project.isNotEmpty() && ticket.isNotEmpty()) {
            button("ticket", adminText("triggers.repository.ticket")) {
                session.open("/projects/" + segment(project) + "/board?task=" + Auto.query(ticket))
            }
        }
        val room = trigger["targetChannelId"].text
        val holder = trigger["agentId"].text
        if (!locked && holder.isNotEmpty() && AutoTriggerRegistry.isRepositoryRoom(registry.channel(room))) {
            button("repair", adminText("triggers.repository.repair")) {
                session.open("/channels/" + segment(room) + "?repositorySetup=" + Auto.query(holder))
            }
        }
    }

    private fun issueWords(trigger: AutoValue): String =
        if (trigger["hasWebhookApiKey"].yes) adminText("triggers.facts.regenerateSecret")
        else adminText("triggers.facts.createSecret")

    private fun webhook(lines: AutoLines, trigger: AutoValue, locked: Boolean): Unit = with(lines) {
        val intake = !trigger["config"]["untrustedInput"].isNull
        val sentry = !trigger["config"]["sentry"].isNull
        val signed = AutoTriggerState.signed(trigger)
        if (sentry || !signed) {
            notice("endpoint-help", when {
                intake -> adminText("triggers.intake.name")
                sentry -> adminText("triggers.sentry.setup")
                else -> adminText("triggers.facts.webhookDescription")
            })
        }
        val address = session.page.route.origin.trimEnd('/') + "/api/" + (if (intake) "" else "v1/workflows/") +
            "triggers/" + (if (signed) segment(trigger.id) + "/" else "") + "webhook"
        code("endpoint", if (sentry) adminText("triggers.sentry.endpoint") else adminText("triggers.facts.endpoint"),
            address)
        if (!signed && !locked) button("secret", issueWords(trigger)) { panel = Panel.Secret }
    }

    // MARK: Over it

    fun sheet(): AutoSheet? {
        val trigger = trigger ?: return null
        val shown = panel ?: return null
        val close: () -> Unit = { panel = null }
        if (shown is Panel.Original) {
            return AutoSheet(adminText("triggers.intake.original"), close = close) {
                AutoOriginal(session, trigger.id, shown.delivery, close)
            }
        }
        if (readOnly(trigger)) return null
        return when (shown) {
            Panel.Edit -> AutoSheet(adminText("triggers.editor.editTitle"), close = close) {
                AutoTriggerEditor(session, registry, trigger, null, close) { query.replace(it) }
            }
            Panel.Delete -> deletion(trigger)
            else -> {
                val done: () -> Unit = {
                    if (!issuing.value) {
                        panel = null
                        autoLaunch { query.reload(session) }
                    }
                }
                AutoSheet(issueWords(trigger), issuing.value, done) {
                    AutoWebhookSecret(session, trigger.id, issueWords(trigger), issuing, done)
                }
            }
        }
    }

    private fun deletion(trigger: AutoValue): AutoSheet {
        val source = trigger["config"]["repositorySource"]
        val warning = when {
            !source.isNull -> adminText("triggers.repository.delete",
                "repository" to source["host"].text + "/" + source["repository"].text,
                "hook" to AutoTriggerState.callback(source, trigger.id))
            trigger["type"].text == "ticket_changed" -> adminText("triggers.detail.deleteTicketWarning")
            else -> adminText("triggers.detail.deleteWarning")
        }
        val close: () -> Unit = { if (!work.busy) panel = null }
        return session.autoSheet(adminText("triggers.detail.deleteTitle"), work.busy, close) {
            notice("warning", warning, NessieTone.Warning)
            button("confirm", deleteWords(), danger = true, disabled = work.busy) { remove() }
            button("cancel", adminText("common.cancel"), disabled = work.busy, run = close)
        }
    }

    // MARK: Changes

    /** One change at a time. [refused] puts a refusal into words; null says nothing. */
    private fun change(id: String, refused: (Exception) -> String?, write: suspend () -> Unit) {
        if (work.busy) return
        actionError = null
        fired = false
        work.run(id, session) {
            try {
                write()
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (error: Exception) {
                actionError = refused(error)
            }
        }
    }

    private suspend fun post(action: String, body: AutoValue = autoObject()) {
        session.autoSend("POST", "$path/$action", body)
    }

    private fun pause() = change("pause", { null }) {
        post("pause")
        reload()
    }

    private fun resume() =
        change("resume", { session.autoError(it, adminText("triggers.detail.resumeFailed")) }) {
            post("resume")
            reload()
        }

    private fun fire(trigger: AutoValue) {
        val type = trigger["type"].text
        val body = autoObject(
            "dedupeKey" to Auto.uuid(), "payload" to autoObject("triggerId" to trigger.id, "triggerType" to type),
            "prompt" to "Run trigger " + trigger["name"].text.ifEmpty { type } + ".")
        change("fire", { session.autoError(it, adminText("triggers.detail.fireFailed")) }) {
            post("fire", body)
            fired = true
            reload()
        }
    }

    private fun reauthorize(trigger: AutoValue, takeOver: Boolean = false) {
        if (work.busy) return
        val offered = canTakeOver(trigger)
        val refused = { error: Exception ->
            val code = error.autoCode
            when {
                code == "TRIGGER_TEAM_CHANGED" -> adminText("triggers.detail.takeOverTeam")
                !takeOver && offered && code == "TRIGGER_REAUTHORIZE_FORBIDDEN" -> {
                    needsTakeOver = true
                    if (trigger["config"]["sentry"].isNull) adminText("triggers.detail.takeOverOwner")
                    else adminText("triggers.detail.takeOverSentry")
                }
                else -> session.autoError(error, adminText("triggers.detail.reauthorizeFailed"))
            }
        }
        needsTakeOver = false
        change("reauthorize", refused) {
            post("reauthorize", if (takeOver) autoObject("takeOver" to true) else autoObject())
            reload()
        }
    }

    private fun remove() {
        val refused = { error: Exception ->
            panel = null
            if (error.autoCode == "TRIGGER_DELETE_BLOCKED") adminText("triggers.detail.deleteBlocked")
            else session.autoError(error, adminText("triggers.detail.deleteFailed"))
        }
        change("delete", refused) {
            session.autoSend("DELETE", path)
            panel = null
            session.back()
        }
    }
}
