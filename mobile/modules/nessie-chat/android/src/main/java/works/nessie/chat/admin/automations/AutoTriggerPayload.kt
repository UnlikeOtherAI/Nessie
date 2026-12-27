package works.nessie.chat

import java.util.Date
import java.util.TimeZone

/** A trigger while it is made or edited (`TriggerFormState`). A webhook's secret is never part of it. */
internal data class AutoTriggerForm(
    val name: String = "",
    val description: String = "",
    val prompt: String = "",
    val enabled: Boolean = true,
    /** It starts a workflow rather than waking an agent. */
    val workflow: Boolean = false,
    val agentId: String = "",
    val installationId: String = "",
    val channelId: String = "",
    val type: String = "manual",
    /** A schedule that repeats, or one that runs once. */
    val repeats: Boolean = false,
    val nextRun: Date? = null,
    val firstRunEdit: Int = 0,
    val until: Date? = null,
    val rolling: Boolean = false,
    val cron: String = "",
    val zone: String = TimeZone.getDefault().id,
    val minutes: String = "60",
    val events: String = "",
    val filter: String = "",
    val ticket: AutoTicketForm = AutoTicketForm(),
    val document: AutoDocumentForm = AutoDocumentForm(),
    val webhook: AutoWebhookForm = AutoWebhookForm(),
    /** A catalogue event and its settings, or `open` for event names a person types. */
    val event: String = AutoTriggerEvent.all.first().name,
    val values: AutoValue = autoObject(),
    val email: AutoEmailForm? = AutoEmailForm(),
    /** Set once a person chooses it; until then the default for its type. */
    val visibility: String? = null,
) {
    /** A cadence change may move the clock while another edit is queued. */
    fun withCurrentFirstRun(saved: AutoValue, acceptedEdit: Int): AutoTriggerForm =
        if (type == "interval" && firstRunEdit <= acceptedEdit) copy(nextRun = parsed(saved["nextRunAt"])) else this

    /** The body of a create or an edit, or why the form cannot be sent. [saved] is the trigger being edited. */
    fun payload(
        session: AdminSession, saved: AutoValue?, event: String, changesVisibility: Boolean, secret: String,
    ): AutoValue {
        val title = name.trim()
        if (title.isEmpty()) throw AutoFormRefusal(session.adminText("triggers.errors.nameRequired"), "name")
        var body = autoObject("name" to title, "enabled" to enabled)
        if (description.isNotBlank()) body = body.setting("description", description.trim())
        return when (type) {
            "scheduled" -> schedule(session, body, saved, changesVisibility)
            "interval" -> interval(session, body, saved)
            "webhook" -> hook(session, body, saved == null, secret)
            "ticket_changed" -> body.setting("config", ticket.config(session))
            "document_changed" -> body.setting("config", document.config(session, saved != null))
            "event" -> body.setting("config",
                if (event == OPEN_EVENT) openEventConfig(session) else values.setting("event", event))
            else -> body
        }
    }

    /** Only what changed: a time shown to the minute never rewrites the saved clock. */
    private fun schedule(
        session: AdminSession, body: AutoValue, saved: AutoValue?, changesVisibility: Boolean,
    ): AutoValue {
        if (!repeats) {
            if (nextRun == null) {
                if (saved?.get("done")?.yes == true && changesVisibility) return body
                throw AutoFormRefusal(session.adminText("triggers.errors.oneOffTimeRequired"))
            }
            return if (nextRun == parsed(saved?.get("nextRunAt"))) body else {
                body.setting("nextRunAt", wireTime(nextRun))
            }
        }
        if (cron.isBlank()) throw AutoFormRefusal(session.adminText("triggers.fields.chooseRepeat"))
        val prior = saved?.get("config") ?: AutoValue.NULL
        var config = autoObject("rollingStatus" to rolling)
        if (cron.trim() != prior["cron"].text.trim()) config = config.setting("cron", cron.trim())
        val local = TimeZone.getDefault().id
        val chosen = zone.trim().ifEmpty { local }
        if (saved == null || chosen != prior["timezone"].text.ifEmpty { local }) {
            config = config.setting("timezone", chosen)
        }
        return body.setting("config", config)
    }

    private fun interval(session: AdminSession, body: AutoValue, saved: AutoValue?): AutoValue {
        val every = minutes.trim().toIntOrNull()
        if (every == null || every <= 0) {
            throw AutoFormRefusal(session.adminText("triggers.errors.intervalWholeMinutes"))
        }
        val prior = saved?.get("config") ?: AutoValue.NULL
        var config = autoObject("rollingStatus" to rolling)
        if (prior["interval_minutes"].number != every.toDouble()) config = config.setting("interval_minutes", every)
        if (until != parsed(prior["until"])) {
            config = config.setting("until", until?.let { wireTime(it) } ?: AutoValue.NULL)
        }
        val next = body.setting("config", config)
        if (nextRun == null || nextRun == parsed(saved?.get("nextRunAt"))) return next
        return next.setting("nextRunAt", wireTime(nextRun))
    }

    private fun hook(session: AdminSession, body: AutoValue, creating: Boolean, secret: String): AutoValue {
        when (webhook.source) {
            "repository" -> throw AutoFormRefusal(session.adminText("triggers.repository.connect"))
            "untrusted" -> {
                if (workflow) throw AutoFormRefusal(session.adminText("triggers.intake.invalid"))
                if (!creating) return body
                return body.setting("visibility", "private")
                    .setting("config", autoObject("untrustedInput" to webhook.intake(session)))
            }
            "sentry" -> {
                if (workflow) throw AutoFormRefusal(session.adminText("triggers.sentry.invalid"))
                val next = body.setting("config", autoObject("sentry" to webhook.sentrySettings(session)))
                if (!creating) return next
                if (secret.length < 16) throw AutoFormRefusal(session.adminText("triggers.sentry.secretRequired"))
                return next.setting("webhookSigningSecret", secret)
            }
            else -> return body
        }
    }

    private fun openEventConfig(session: AdminSession): AutoValue {
        val names = events.lines().map { it.trim() }.filter { it.isNotEmpty() }
        if (names.isEmpty()) throw AutoFormRefusal(session.adminText("triggers.errors.eventNameRequired"))
        var config = autoObject("events" to names)
        if (filter.isNotBlank()) {
            val parsed = AutoValue.parse(filter)
                ?: throw AutoFormRefusal(session.adminText("triggers.errors.eventFilterJson"))
            if (!parsed.isObject) throw AutoFormRefusal(session.adminText("triggers.errors.eventFilterObject"))
            config = config.setting("filter", parsed)
        }
        // The server merges what it is sent, so empty instructions take the saved ones away.
        return if (workflow) config else config.setting("prompt", prompt.trim())
    }

    companion object {
        val AGENT_ONLY = listOf("ticket_changed", "document_changed")
        const val OPEN_EVENT = "open"

        private fun parsed(raw: AutoValue?): Date? = Auto.filled(raw?.text)?.let { parseTime(it) }

        fun of(trigger: AutoValue, channels: List<AutoValue>): AutoTriggerForm {
            val config = trigger["config"]
            val type = trigger["type"].text
            val room = trigger["targetChannelId"].text
            val named = if (type == "event") config["event"].text else ""
            val fresh = AutoTriggerForm()
            return AutoTriggerForm(
                name = trigger["name"].text,
                description = trigger["description"].text,
                prompt = config["prompt"].text,
                enabled = trigger["enabled"].yes,
                workflow = trigger["agentId"].text.isEmpty(),
                agentId = trigger["agentId"].text,
                installationId = trigger["workflowInstallationId"].text,
                channelId = if (channels.any { it.id == room }) room else "",
                type = type,
                repeats = config["cron"].text.isNotBlank(),
                nextRun = parsed(trigger["nextRunAt"]),
                until = parsed(config["until"]),
                rolling = config["rollingStatus"].yes,
                cron = config["cron"].text,
                zone = config["timezone"].text.ifEmpty { fresh.zone },
                minutes = config["interval_minutes"].number?.toInt()?.toString() ?: fresh.minutes,
                events = config["events"].strings.joinToString("\n"),
                filter = if (config["filter"].isObject) config["filter"].pretty() else "",
                ticket = if (type != "ticket_changed") fresh.ticket else {
                    AutoTicketForm.of(config).copy(projectId = trigger["scopeProjectId"].text)
                },
                document = if (type == "document_changed") AutoDocumentForm.of(config) else fresh.document,
                webhook = AutoWebhookForm.of(config),
                event = named.ifEmpty { OPEN_EVENT },
                values = if (named.isEmpty()) fresh.values else config.setting("event", null),
                email = AutoEmailForm.of(trigger),
            )
        }
    }
}

/** An event an agent can listen to by name (`internal-events` in the shared schemas). */
internal class AutoTriggerEvent(
    val name: String,
    /** Its threads open in a public project channel a person picks, rather than a channel of its own. */
    val inProject: Boolean,
    val perHour: Int?,
    val perDay: Int?,
    val untrusted: Boolean,
    val scoped: Boolean,
    /** What a refusal can name. */
    val fields: List<String>,
) {
    fun label(session: AdminSession) = word(session, "label", name)
    fun about(session: AdminSession) = word(session, "description", name)
    fun subject(session: AdminSession) = word(session, "subject", name)
    fun listensTo(session: AdminSession) = Auto.filled(word(session, "listensTo", ""))
    fun skip(session: AdminSession, reason: String) = Auto.filled(word(session, "skip.$reason", ""))

    private fun word(session: AdminSession, key: String, fallback: String): String =
        AutoLines(session).word(Auto.adminKey("triggers.internalEvents." + name + "." + key), fallback)

    companion object {
        val all = listOf(
            AutoTriggerEvent("social.page_comment", inProject = false, perHour = 12, perDay = 40, untrusted = true,
                scoped = true, fields = listOf("endpointId", "mode", "instructions")),
            AutoTriggerEvent("newsletter.activity", inProject = false, perHour = null, perDay = null,
                untrusted = false, scoped = false, fields = listOf("instructions")),
            AutoTriggerEvent("board.issue_arrived", inProject = true, perHour = 1, perDay = 1, untrusted = true,
                scoped = true, fields = listOf("projectId", "sourceId", "instructions")),
            AutoTriggerEvent("clients.support_triage", inProject = true, perHour = 6, perDay = 20, untrusted = true,
                scoped = true, fields = listOf("endpointId", "projectId", "boardId", "instructions")),
        )

        fun named(name: String): AutoTriggerEvent? = all.firstOrNull { it.name == name }
    }
}
