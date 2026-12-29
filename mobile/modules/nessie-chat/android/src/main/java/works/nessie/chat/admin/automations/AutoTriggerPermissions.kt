package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import works.nessie.ui.NessieTone

/**
 * Whether a private scheduled task may run on its owner's own plan, and whether its reports count in the weekly review
 * (`ScheduledPermissions`, `usePersonalPermission`, `useWeeklyRows`).
 */
internal class AutoSchedulePermission {
    private val grant = AutoQuery()
    private val weekly = AutoQuery()
    private val availability = AutoQuery()
    private val granting = AutoWork()
    private val sharing = AutoWork()

    /** Pressed while the computer had still to agree. The grant is made as soon as it does. */
    private var waiting by mutableStateOf(false)
    private var saving by mutableStateOf<Boolean?>(null)
    private var refused by mutableStateOf(false)
    private var weeklyRefused by mutableStateOf(false)

    private fun base(trigger: AutoValue) = "/api/v1/workflows/triggers/" + segment(trigger.id)

    /** Reads both permissions, and the first again while a computer has still to agree. */
    suspend fun watch(session: AdminSession, trigger: AutoValue) {
        if (trigger["type"].text != "scheduled") return
        val agent = trigger["agentId"].text
        val own = trigger["visibility"].text == "private"
        coroutineScope {
            launch { grant.load(session, base(trigger) + "/personal-inference-authorization") }
            launch { weekly.load(session, if (own) base(trigger) + "/weekly-projection" else null) }
            launch {
                availability.load(session,
                    if (agent.isEmpty()) null else "/api/v1/agents/" + segment(agent) + "/availability")
            }
        }
        settle(session, trigger)
        while (true) {
            delay(5_000)
            if (grant.data?.get("status")?.text == "local_consent_required" && !granting.busy) {
                grant.reload(session)
                settle(session, trigger)
            }
        }
    }

    private fun settle(session: AdminSession, trigger: AutoValue) {
        val state = grant.data ?: return
        if (!waiting || grant.failure != null || !state["canAuthorize"].yes) return
        if (state["status"].text != "needs_authorization") return
        waiting = false
        change(session, trigger, true)
    }

    private fun change(session: AdminSession, trigger: AutoValue, authorize: Boolean) {
        val state = grant.data ?: return
        if (granting.busy) return
        refused = false
        saving = authorize
        val body = autoObject("authorize" to authorize, "expectedRevision" to state["revision"])
        granting.run("grant", session) {
            try {
                session.autoSend("POST", base(trigger) + "/personal-inference-authorization", body)
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (_: Exception) {
                refused = true
            }
            try {
                grant.reload(session)
            } finally {
                saving = null
            }
        }
    }

    fun rows(lines: AutoLines, trigger: AutoValue, agent: String) {
        if (trigger["type"].text != "scheduled") return
        personal(lines, trigger, agent)
        shared(lines, trigger)
    }

    private fun personal(lines: AutoLines, trigger: AutoValue, agent: String): Unit = with(lines) {
        val state = grant.data ?: return@with
        val revocable = state["canRevoke"].yes
        if (!state["eligible"].yes || !state["usesChatgpt"].yes && !revocable) return@with
        val status = if (grant.failure == null) state["status"].text else "source_unavailable"
        val away = status == "source_unavailable" || status == "not_connected"
        val pending = waiting && status == "local_consent_required"
        // A grant kept while its source is away resumes with it, so it still reads as on.
        val isOn = saving ?: (status == "authorized" || pending || revocable && away)
        val canTurnOn = status == "local_consent_required" || state["canAuthorize"].yes && grant.failure == null
        val locked = granting.busy || if (isOn) !pending && !revocable else !canTurnOn
        val inference = availability.data?.get("inference") ?: AutoValue.NULL
        val computer = if (inference["provider"].text == "executor/chatgpt") inference else AutoValue.NULL
        val flip: () -> Unit = {
            refused = false
            when {
                !isOn && status == "local_consent_required" -> waiting = true
                isOn && pending -> waiting = false
                else -> change(session, trigger, !isOn)
            }
        }
        toggle("personal", if (agent.isEmpty()) adminText("triggers.personal.labelNoName")
            else adminText("triggers.personal.label", "name" to agent), isOn,
            adminText("triggers.personal.description"), if (locked) null else flip)
        if (pending) {
            notice("waiting", if (computer.isNull) adminText("triggers.personal.waitingNoName")
                else adminText("triggers.personal.waiting", "computer" to computer["computerLabel"].text))
        } else if (away) {
            val executor = computer["executorId"].text
            row("computer", adminText("triggers.personal.openComputer"),
                if (status == "not_connected") adminText("triggers.personal.status.not_connected")
                else adminText("triggers.personal.status.source_unavailable")) {
                session.open(if (executor.isEmpty()) "/admin/personal/computers"
                    else "/admin/computers/" + segment(executor))
            }
        }
        if (refused) notice("personal-error", adminText("triggers.personal.error"), NessieTone.Danger)
    }

    private fun shared(lines: AutoLines, trigger: AutoValue): Unit = with(lines) {
        val state = weekly.data
        if (trigger["visibility"].text != "private" || state == null) return@with
        val isOn = state["canWithdraw"].yes
        if (!isOn && !state["eligible"].yes) return@with
        val scope = state["expectedScope"].text
        val cron = state["cadence"]["cron"].text
        val stale = isOn && !state["authorized"].yes
        val detail = if (stale) adminText("triggers.weeklyProjection.stale") else {
            adminText("triggers.weeklyProjection.description",
                "channel" to state["channel"].text, "zone" to state["cadence"]["timezone"].text,
                "cron" to if (cron.isEmpty()) "" else {
                    TriggerFacts.schedule(cron, null, session.page.triggerSpeech())
                })
        }
        val flip: () -> Unit = {
            weeklyRefused = false
            sharing.run("weekly", session) {
                try {
                    session.autoSend("POST", base(trigger) + "/weekly-projection",
                        autoObject("authorize" to !isOn, "expectedScope" to scope))
                } catch (stopped: CancellationException) {
                    throw stopped
                } catch (_: Exception) {
                    weeklyRefused = true
                }
                weekly.reload(session)
            }
        }
        val locked = scope.isEmpty() || sharing.busy || weekly.fetching || weekly.failure != null
        toggle("weekly", adminText("triggers.weeklyProjection.label"), isOn, detail, if (locked) null else flip)
        if (weeklyRefused) {
            notice("weekly-error", adminText("triggers.weeklyProjection.error"), NessieTone.Danger)
        }
    }
}

/**
 * What the owner lets an assistant answer by itself on one email watch (`useReplyConsent`). Approval is the owner's own
 * press; a request the agent made is answered here too.
 */
internal class AutoReplyConsent {
    private val permission = AutoQuery()
    private val projects = AutoQuery()
    private val routing = AutoQuery()
    private val handing = AutoWork()
    private var project by mutableStateOf("")
    private var duration by mutableStateOf("30d")
    private var busy by mutableStateOf(false)
    private var error by mutableStateOf<Exception?>(null)

    suspend fun load(session: AdminSession, trigger: AutoValue, asks: Boolean) = coroutineScope {
        val named = AutoEmailForm.of(trigger)?.sender?.isNull == false
        launch { permission.load(session, if (asks) AutoEmailReplies.path(trigger.id) else null) }
        launch { projects.load(session, if (asks && named) "/api/v1/tasks/projects" else null) }
    }

    /** Who answers this mailbox now. */
    suspend fun route(session: AdminSession, inbox: AutoInbox?) =
        routing.load(session, if (inbox?.handover == null) null else inbox.path)

    fun rows(lines: AutoLines, trigger: AutoValue, options: AutoQuery, agent: String, asks: Boolean): Unit =
        with(lines) {
            val email = AutoEmailForm.of(trigger) ?: return@with
            email.choice(options.data)?.let { choice ->
                row("mailbox", choice["label"].text) { session.open(AutoEmailForm.settings(choice)) }
            }
            if (email.legacy) notice("legacy", adminText("triggers.emailReceived.legacy"))
            inbox(trigger, options.data, agent)?.items(this, routing, handing) { options.reload(session) }
            if (asks) consent(this, trigger, email, options.data, agent)
        }

    private fun consent(
        lines: AutoLines, trigger: AutoValue, email: AutoEmailForm, options: AutoValue?, agent: String,
    ): Unit = with(lines) {
        val requests = permission.data?.get("requests")?.items.orEmpty()
        val live = requests.firstOrNull { it["state"].text == "active" || it["state"].text == "pending" }
        val current = live ?: requests.firstOrNull()
        val pending = live?.takeIf { it["state"].text == "pending" }
        val scope = live?.get("scope") ?: AutoValue.NULL
        heading("consent", adminText("emailTriggerReplies.title"))
        if (permission.pending) {
            loading("consent-pending", adminText("emailTriggerReplies.loading"))
            return@with
        }
        permission.failure?.let { failure ->
            val message = session.autoError(failure, adminText("emailTriggerReplies.readFailed"))
            lines.pending(permission, message, prefix = "consent-")
            return@with
        }
        trouble(this)
        if (pending != null) {
            notice("asked", adminText("emailTriggerReplies.asked",
                "agent" to agent, "sender" to pending["scope"]["senderAddress"].text))
        } else if (permission.data != null && current == null) {
            notice("none", adminText("emailTriggerReplies.none"))
        }
        fun address(name: String, known: AutoValue?): String = Auto.filled(scope[name].text)
            ?: known?.let { AutoEmailForm.address(it["label"].text) }
            ?: current?.get("scope")?.get(name)?.text.orEmpty()
        val from = address("accountAddress", email.choice(options))
        val sender = address("senderAddress", email.correspondent(options))
        if (from.isNotEmpty() && sender.isNotEmpty()) {
            notice("scope", adminText("emailTriggerReplies.scope",
                "agent" to agent, "sender" to sender, "account" to from))
        }
        if (current != null) terms(this, current, live)
        val instructions = scope["instructions"].text.ifEmpty { trigger["config"]["prompt"].text }
        if (instructions.isNotEmpty()) {
            row("instructions", adminText("emailTriggerReplies.instructions"), instructions)
        }
        decisions(this, trigger, email, current, live)
    }

    private fun trouble(lines: AutoLines): Unit = with(lines) {
        val failure = error ?: return@with
        val conflict = failure.autoCode == "EMAIL_REPLY_PERMISSION_EXISTS"
        notice("consent-error", when {
            conflict -> adminText("emailTriggerReplies.conflict")
            failure is AutoFormRefusal -> failure.message
            else -> session.autoError(failure, adminText("emailTriggerReplies.failed"))
        }, NessieTone.Danger)
        val address = failure.autoDetails["reviewUrl"].text
        if (conflict && REVIEW.matches(address)) {
            button("existing", adminText("emailTriggerReplies.reviewExisting")) { session.open(address) }
        }
    }

    private fun terms(lines: AutoLines, request: AutoValue, live: AutoValue?): Unit = with(lines) {
        val state = request["state"].text
        val word = when (state) {
            "active" -> adminText("emailTriggerReplies.active")
            "expired" -> adminText("emailTriggerReplies.expired")
            "revoked" -> adminText("emailTriggerReplies.revoked")
            "unavailable" -> adminText("emailTriggerReplies.unavailable")
            else -> null
        }
        if (word != null) row("scope-state", adminText("emailTriggerReplies.state"), word)
        if (state == "active") {
            val ends = request["expiresAt"].text
            row("scope-expires", adminText("emailTriggerReplies.expires"),
                if (ends.isEmpty()) AutoEmailReplies.word(this, "forever") else stamp(ends))
        }
        Auto.filled(live?.get("projectName")?.text)?.let {
            row("scope-project", adminText("emailTriggerReplies.project"), it)
        }
    }

    private fun decisions(
        lines: AutoLines, trigger: AutoValue, email: AutoEmailForm, current: AutoValue?, live: AutoValue?,
    ): Unit = with(lines) {
        val pending = live?.takeIf { it["state"].text == "pending" }
        val allowed = permission.data?.get("canApprove")?.yes == true
        // Off, with a correspondent named: the owner can allow it with one press.
        val offered = live == null && !email.sender.isNull && allowed
        if (offered && !busy) {
            select("project", adminText("emailTriggerReplies.project"), project,
                autoChoices(projects.data?.items.orEmpty(), adminText("emailTriggerReplies.noProject"))) {
                project = it
            }
        }
        if (allowed && (pending != null || offered) && !busy) {
            select("duration", adminText("emailTriggerReplies.duration"), duration,
                AutoEmailReplies.DURATIONS.map { it to AutoEmailReplies.word(this, it) }) { duration = it }
        }
        val base = AutoEmailReplies.path(trigger.id) + "/"
        if (pending != null && allowed) {
            button("approve", adminText("emailTriggerReplies.allowRequest"), primary = true, disabled = busy) {
                val body = autoObject("duration" to duration)
                press(session) { session.autoSend("POST", base + segment(pending.id) + "/approve", body) }
            }
        }
        if (current != null && current["state"].text in listOf("pending", "active", "unavailable")) {
            button("revoke", if (pending == null) adminText("emailTriggerReplies.stop")
                else adminText("emailTriggerReplies.decline"), disabled = busy) {
                press(session) { session.autoSend("POST", base + segment(current.id) + "/revoke", autoObject()) }
            }
        }
        if (offered) {
            button("allow", adminText("emailTriggerReplies.allow"), primary = true, disabled = busy) {
                val chosen = duration
                val within = project
                press(session) { AutoEmailReplies.allow(session, trigger.id, email.sender, chosen, within) }
            }
        }
    }

    private fun press(session: AdminSession, write: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        autoLaunch {
            try {
                write()
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (failed: Exception) {
                error = failed
            }
            try {
                permission.reload(session)
            } finally {
                busy = false
            }
        }
    }

    companion object {
        private val REVIEW = Regex("/admin/automations/triggers/[a-f0-9-]{36}")

        /** Only a personal assistant that answers by itself needs the permission. */
        fun asks(email: AutoEmailForm?, agent: AutoValue?): Boolean =
            email != null && !email.legacy && email.behavior == "automatic" &&
                agent?.get("agentKind")?.text == "personal_assistant"

        fun inbox(trigger: AutoValue, options: AutoValue?, agent: String): AutoInbox? {
            val email = AutoEmailForm.of(trigger) ?: return null
            val holder = trigger["agentId"].text
            if (email.legacy || !trigger["config"]["mailboxRouting"].isNull || holder.isEmpty()) return null
            val choice = email.choice(options) ?: return null
            return AutoInbox(choice, holder, agent, AutoInbox.Role.Watch)
        }
    }
}
