package works.nessie.chat

import android.icu.text.ListFormatter
import org.json.JSONObject
import works.nessie.ui.NessieTone
import java.text.DateFormat
import java.util.Date
import java.util.Locale

/**
 * How a trigger's row reads: the page's language, the words of `Triggers.xcstrings` with their `{{placeholders}}`
 * filled, and how a sentence lists several of them. A check can give its own.
 */
internal class TriggerSpeech(
    val locale: Locale,
    val word: (String, Map<String, String>) -> String,
    val list: (List<String>) -> String,
) {
    operator fun invoke(key: String, values: Map<String, String> = emptyMap()): String = word(key, values)
}

/** A word of `Triggers.xcstrings`, with its `{{placeholders}}` filled: what a trigger's row says. */
internal fun PageSession.triggerWord(key: String, vararg values: Pair<String, Any?>) =
    copy.text("Triggers", key, *values)

/** How a trigger's row reads on this page, as the web reads it: "Monday, Tuesday and Wednesday". */
internal fun PageSession.triggerSpeech() = TriggerSpeech(
    copy.locale,
    { key, values -> triggerWord(key, *values.toList().toTypedArray()) },
    { words -> ListFormatter.getInstance(copy.locale).format(words) },
)

/**
 * What one trigger's row says, as the web's row says it (`AgentTriggerRow.tsx`, `trigger-presentation.ts`,
 * `lib/schedule-words.ts` and `lib/status-sentences.ts`). Somebody who cannot open the trigger's page learns from
 * the row alone when it runs, what it does and how it stands.
 */
internal object TriggerFacts {
    /** A status in a word, and the tone it is drawn in. */
    data class State(val label: String, val tone: NessieTone)

    // ── When it runs ──

    /** A repeating schedule in words, with its time zone when one is named: "Every day at 09:00 (Europe/Prague)". */
    fun schedule(expression: String, zone: String?, speech: TriggerSpeech): String {
        val fields = expression.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        val named = if (fields.size == 5) describe(fields, speech) else null
        val text = named ?: speech("schedule.custom")
        val place = zone?.trim().orEmpty()
        if (place.isEmpty()) return text
        return speech("schedule.withTimezone", mapOf("schedule" to text, "timezone" to place))
    }

    /** The five fields of a schedule the web puts into words; null for one it leaves as "on a repeating schedule". */
    private fun describe(fields: List<String>, speech: TriggerSpeech): String? {
        val (minute, hour, dayOfMonth, month, dayOfWeek) = fields
        val anyDay = dayOfMonth == "*" && month == "*" && dayOfWeek == "*"
        if (hour == "*" && anyDay && (minute == "*" || step(minute) != null)) {
            val every = step(minute) ?: 1
            return if (every == 1) speech("schedule.everyMinute")
                else speech("schedule.everyMinutes", mapOf("count" to every.toString()))
        }
        val past = whole(minute, 0..59) ?: return null
        if (hour == "*" && anyDay) {
            return if (past == 0) speech("schedule.everyHourOnTheHour")
                else speech("schedule.everyHourAtPast", mapOf("minute" to past.toString()))
        }
        val hours = step(hour)
        if (hours != null && anyDay) {
            val every = if (hours == 1) speech("schedule.everyHour")
                else speech("schedule.everyHours", mapOf("count" to hours.toString()))
            return if (past == 0) every
                else speech("schedule.withMinutePast", mapOf("schedule" to every, "minute" to past.toString()))
        }
        val ofClock = whole(hour, 0..23) ?: return null
        if (month != "*") return null
        val time = String.format(Locale.ROOT, "%02d:%02d", ofClock, past)
        if (dayOfMonth == "*" && dayOfWeek == "*") return speech("schedule.everyDayAt", mapOf("time" to time))
        if (dayOfMonth == "*") {
            val days = weekdays(dayOfWeek, speech) ?: return null
            return speech("schedule.daysAt", mapOf("days" to days, "time" to time))
        }
        val day = if (dayOfWeek == "*") whole(dayOfMonth, 1..31) else null
        if (day != null) {
            return speech("schedule.monthlyOrdinal", mapOf("ordinal" to ordinal(day, speech), "time" to time))
        }
        return null
    }

    /** A whole number as the server sent it, or 0: the web reads a number here and nothing else. */
    private fun JSONObject.whole(name: String): Long = (opt(name) as? Number)?.toLong() ?: 0L

    /** A field that is one or two digits inside `range`. */
    private fun whole(field: String, range: IntRange): Int? {
        if (field.length !in 1..2 || field.any { it !in '0'..'9' }) return null
        return field.toIntOrNull()?.takeIf { it in range }
    }

    /** A star, a slash and a number: every so many. Null for any other field. */
    private fun step(field: String): Int? = if (field.startsWith("*/")) whole(field.substring(2), 0..99) else null

    /** Which days of the week, in words. Null for a field the web leaves to its custom editor. */
    private fun weekdays(field: String, speech: TriggerSpeech): String? {
        if (field == "1-5") return speech("schedule.weekdays")
        if (field in setOf("0,6", "6,0", "6-7")) return speech("schedule.weekends")
        val names = mutableListOf<String>()
        for (part in field.split(",")) {
            val number = whole(part, 0..7) ?: return null
            val name = dayWord(number % 7, speech)
            if (name !in names) names += name
        }
        return speech("schedule.everyDays", mapOf("days" to speech.list(names)))
    }

    /** A day of the week, from Sunday as 0. */
    private fun dayWord(day: Int, speech: TriggerSpeech): String = when (day) {
        0 -> speech("schedule.days.sunday")
        1 -> speech("schedule.days.monday")
        2 -> speech("schedule.days.tuesday")
        3 -> speech("schedule.days.wednesday")
        4 -> speech("schedule.days.thursday")
        5 -> speech("schedule.days.friday")
        else -> speech("schedule.days.saturday")
    }

    /** The day of a month as the language writes an ordinal: "3rd", "1er", "3.". */
    private fun ordinal(day: Int, speech: TriggerSpeech): String {
        val suffix = when (speech.locale.language) {
            "en" -> {
                val short = listOf("th", "st", "nd", "rd")
                if (day % 100 in 11..13) "th" else if (day % 10 < short.size) short[day % 10] else "th"
            }
            "fr" -> if (day == 1) "er" else "e"
            "de", "cs" -> "."
            else -> "º"
        }
        return speech("schedule.ordinal", mapOf("day" to day.toString(), "suffix" to suffix))
    }

    /** A moment as a list writes it: the day and the time. */
    fun stamp(raw: String, speech: TriggerSpeech): String = runCatching {
        val date = parseTime(raw) ?: return raw
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, speech.locale).format(date)
    }.getOrDefault(raw)

    /** A moment shortly put: "in 5 min", "3 h ago". Null for a time that does not read. */
    fun relative(raw: String, now: Date, speech: TriggerSpeech): String? {
        val date = parseTime(raw) ?: return null
        val delta = date.time - now.time
        val ahead = delta >= 0
        val minutes = Math.round(Math.abs(delta) / 60_000.0)
        if (minutes < 1) return speech(if (ahead) "relative.soon" else "relative.now")
        if (minutes < 60) {
            val key = if (ahead) "relative.inMinutes" else "relative.minutesAgo"
            return speech(key, mapOf("count" to minutes.toString()))
        }
        val hours = Math.round(minutes / 60.0)
        if (hours < 48) {
            return speech(if (ahead) "relative.inHours" else "relative.hoursAgo", mapOf("count" to hours.toString()))
        }
        val days = Math.round(hours / 24.0)
        return speech(if (ahead) "relative.inDays" else "relative.daysAgo", mapOf("count" to days.toString()))
    }

    // ── What it does ──

    /** Whether it is an arrival watch, which is set up and changed by talking to the assistant. */
    fun isWatch(trigger: JSONObject) = !trigger.isNull("watchState")

    /** A watch that has finished: arrived, ran out of time, or was stopped. Nothing is left to pause. */
    fun isSettledWatch(trigger: JSONObject) = trigger.text("watchState") in setOf("arrived", "ended")

    /** Whether it is an Email received trigger, as the web reads one. */
    fun isEmailReceived(trigger: JSONObject) =
        trigger.text("type") == "event" && trigger.obj("config").cardStrings("events") == listOf("comms.email.received")

    /** The source of a managed trigger, which names it in the catalogue's own words. */
    fun managedName(trigger: JSONObject, speech: TriggerSpeech): String? =
        when (trigger.obj("config").text("managedMailSource")) {
            "clients.reply" -> speech("managedSource.responder")
            "clients.service" -> speech("managedSource.service")
            "agent-email.inbound" -> speech("managedSource.inbound")
            else -> null
        }

    /**
     * When a trigger runs, in one line (`getScheduleSummary`): a watch by what it waits for, a schedule in words, an
     * event by its name.
     */
    fun summary(trigger: JSONObject, speech: TriggerSpeech, now: Date = Date()): String {
        val config = trigger.obj("config")
        val waited = config.obj("watch")
        if (isWatch(trigger) && waited.text("until").isNotEmpty()) return watch(waited, speech)
        if (isEmailReceived(trigger)) return speech("emailReceived.label")
        when (trigger.text("type")) {
            "manual" -> return speech("summary.manual")
            "webhook" -> {
                if (!config.isNull("untrustedInput")) return speech("intake.name")
                return speech(if (config.isNull("repositorySource")) "summary.webhook" else "repository.name")
            }
            "ticket_changed" -> return ticket(config, speech)
            "document_changed" -> return document(config, speech)
            "event" -> return event(config, speech)
            "interval" -> {
                val minutes = config.whole("interval_minutes")
                return if (minutes == 0L) speech("summary.intervalUnset")
                    else speech("summary.everyMinutes", mapOf("count" to minutes.toString()))
            }
        }
        val cron = config.text("cron").trim()
        if (cron.isNotEmpty()) return schedule(cron, config.text("timezone"), speech)
        if (trigger.optBoolean("done")) return speech("summary.oneOff")
        val next = trigger.text("nextRunAt")
        if (next.isEmpty()) return speech("summary.oneOffUnscheduled")
        return speech("summary.once", mapOf("time" to (relative(next, now, speech) ?: stamp(next, speech))))
    }

    /** An arrival watch: what it waits for and until when (`getArrivalWatchSummary`). */
    private fun watch(watch: JSONObject, speech: TriggerSpeech): String {
        val until = watch.text("until")
        val day = DateFormat.getDateInstance(DateFormat.MEDIUM, speech.locale)
        val date = parseTime(until)?.let { day.format(it) } ?: until
        if (watch.text("source") == "slack") return speech("watch.summary.slack", mapOf("date" to date))
        val from = watch.cardStrings("from").filter { it.isNotEmpty() }
        if (from.isEmpty()) return speech("watch.summary.email", mapOf("date" to date))
        return speech("watch.summary.emailFrom", mapOf("date" to date, "from" to from.joinToString(", ")))
    }

    /** A ticket trigger: how many columns start work, or that it starts none (`getTicketTriggerSummary`). */
    private fun ticket(config: JSONObject, speech: TriggerSpeech): String {
        if (config.text("boardId").isEmpty()) return speech("summary.configNeedsAttention")
        when (config.text("admission")) {
            "manual" -> return speech("ticket.manual")
            "assignment_and_column" -> return speech("ticket.both")
        }
        val columns = config.obj("pickup").cardStrings("columnIds").count { it.isNotEmpty() }
        return when (columns) {
            0 -> speech("summary.ticketNone")
            1 -> speech("summary.ticketOne")
            else -> speech("summary.ticketMany", mapOf("count" to columns.toString()))
        }
    }

    /** A document trigger: what it reviews, and after how quiet a while (`getDocumentTriggerSummary`). */
    private fun document(config: JSONObject, speech: TriggerSpeech): String {
        val action = when (config.text("fireOn")) {
            "save" -> speech("document.action.save")
            "publish" -> speech("document.action.publish")
            else -> return speech("summary.configNeedsAttention")
        }
        if (config.text("spaceId").isEmpty()) return speech("summary.configNeedsAttention")
        val pages = config.cardStrings("pageIds").count { it.isNotEmpty() }
        val labels = config.cardStrings("labels").filter { it.isNotEmpty() }
        val scope = when {
            pages > 0 -> speech(
                if (pages == 1) "document.scope.pageOne" else "document.scope.pageMany",
                mapOf("count" to pages.toString()),
            )
            config.text("folderPageId").isNotEmpty() -> {
                speech("document.scope.folder", mapOf("kinds" to documentKinds(config, speech)))
            }
            else -> speech("document.scope.space", mapOf("kinds" to documentKinds(config, speech)))
        }
        val named = if (labels.isEmpty()) ""
            else speech("document.summary.labels", mapOf("labels" to labels.joinToString(", ")))
        return speech(
            if (labels.isEmpty()) "document.summary.review" else "document.summary.reviewWithLabels",
            mapOf(
                "action" to action, "scope" to scope, "labels" to named,
                "quiet" to quiet(config.whole("quietSeconds"), speech),
            ),
        )
    }

    /** "documents and files", "documents", "files", as the middle of a sentence. */
    private fun documentKinds(config: JSONObject, speech: TriggerSpeech): String {
        val names = config.cardStrings("kinds")
        if ("document" in names && "file" in names) return speech("document.kinds.both")
        val kind = if ("file" in names) "document.kinds.file.label" else "document.kinds.document.label"
        return speech(kind).lowercase()
    }

    /** "3 s", "45 s", "1 h 30 min". */
    private fun quiet(seconds: Long, speech: TriggerSpeech): String {
        if (seconds < 60) return speech("document.duration.seconds", mapOf("count" to seconds.toString()))
        val parts = listOf(
            if (seconds / 3600 > 0) {
                speech("document.duration.hours", mapOf("count" to (seconds / 3600).toString()))
            } else null,
            if (seconds % 3600 / 60 > 0) {
                speech("document.duration.minutes", mapOf("count" to (seconds % 3600 / 60).toString()))
            } else null,
            if (seconds % 60 > 0) {
                speech("document.duration.seconds", mapOf("count" to (seconds % 60).toString()))
            } else null,
        )
        return parts.filterNotNull().joinToString(" ")
    }

    /** An event trigger: a catalogue event by its label, open events by their names. */
    private fun event(config: JSONObject, speech: TriggerSpeech): String {
        val named = config.text("event")
        if (named.isNotEmpty()) {
            val key = "internalEvents.$named.label"
            val label = speech(key)
            return if (label == key) named else label
        }
        val events = config.cardStrings("events").filter { it.isNotBlank() }
        if (events.isEmpty()) return speech("summary.noEvents")
        return speech("summary.onEvents", mapOf("events" to events.joinToString(", ")))
    }

    // ── How it stands ──

    /**
     * The trigger's state as a pill shows it (`triggerStateSentence`): a watch by its own state, a spent one-off as
     * done, a schedule stopped by repeated failures as the recovery it needs.
     */
    fun state(trigger: JSONObject, speech: TriggerSpeech): State {
        if (trigger.obj("scheduledFailures").optBoolean("paused")) {
            return State(speech("circuit.paused"), NessieTone.Danger)
        }
        val watch = trigger.text("watchState")
        if (watch.isNotEmpty() && (watch != "watching" || trigger.text("status") == "active")) {
            return when (watch) {
                "arrived" -> State(speech("statusSentences.trigger.watch.arrived.label"), NessieTone.Success)
                "ended" -> State(speech("statusSentences.trigger.watch.ended.label"), NessieTone.Neutral)
                else -> State(speech("statusSentences.trigger.watch.watching.label"), NessieTone.Info)
            }
        }
        if (trigger.optBoolean("done")) return State(speech("statusSentences.trigger.done.label"), NessieTone.Neutral)
        return when (trigger.text("status")) {
            "error" -> State(speech("statusSentences.trigger.error.label"), NessieTone.Danger)
            "needs_reauthorization" -> {
                State(speech("statusSentences.trigger.needs_reauthorization.label"), NessieTone.Warning)
            }
            "paused" -> State(speech("statusSentences.trigger.paused.label"), NessieTone.Warning)
            "active" -> State(speech("statusSentences.trigger.active.label"), NessieTone.Success)
            else -> State(speech("statusSentences.unknown.label"), NessieTone.Neutral)
        }
    }

    /** How many runs have failed in a row, once any has (`scheduledFailures.count`). */
    fun failures(trigger: JSONObject, speech: TriggerSpeech): String? {
        val count = trigger.obj("scheduledFailures").optInt("count")
        return if (count <= 0) null else speech("circuit.count", mapOf("count" to count.toString()))
    }

    /** Why a schedule has stopped, and what to do about it (`getTriggerHealthMessage`); null while it runs. */
    fun health(trigger: JSONObject, speech: TriggerSpeech): String? {
        when (trigger.obj("scheduledFailures").text("lastError")) {
            "agent_run_failed" -> return speech("circuit.errors.agent_run_failed")
            "delivery_failed" -> return speech("circuit.errors.delivery_failed")
            "workflow_run_failed" -> return speech("circuit.errors.workflow_run_failed")
        }
        val reason = trigger.text("healthReason")
        if (reason.isEmpty()) return null
        val key = when (reason) {
            "channel_access_lost" -> "health.channelAccessLost"
            "agent_channel_access_lost" -> "health.agentChannelAccessLost"
            "document_trigger_access_lost" -> "health.documentTriggerAccessLost"
            "document_trigger_config_invalid" -> "health.documentTriggerConfigInvalid"
            "internal_event_authority_lost" -> "health.internalEventAuthorityLost"
            "internal_event_scope_gone" -> "health.internalEventScopeGone"
            "internal_event_config_invalid" -> "health.internalEventConfigInvalid"
            "launch_origin_invalid" -> "health.launchOriginInvalid"
            "member_inactive" -> "health.memberInactive"
            "team_unreachable" -> "health.teamUnreachable"
            "uoa_identity_unverifiable" -> "health.uoaIdentityUnverifiable"
            else -> null
        }
        if (key != null) return speech(key)
        val detail = trigger.text("healthDetail")
        return if (detail.isEmpty()) speech("health.stopped") else detail
    }

    /** What a run is doing, in one chip (`TriggerRunState`); null when there is nothing to state. */
    fun runState(activity: JSONObject?, speech: TriggerSpeech): State? {
        val running = activity?.rows("running").orEmpty().size
        if (running > 0) {
            val key = if (running == 1) "runState.running" else "runState.runningCount"
            return State(speech(key, mapOf("count" to running.toString())), NessieTone.Accent)
        }
        return when (activity?.text("lastOutcome")) {
            "completed" -> State(speech("runState.succeeded"), NessieTone.Success)
            "failed" -> State(speech("runState.failed"), NessieTone.Danger)
            "cancelled" -> State(speech("runState.cancelled"), NessieTone.Neutral)
            else -> null
        }
    }
}
