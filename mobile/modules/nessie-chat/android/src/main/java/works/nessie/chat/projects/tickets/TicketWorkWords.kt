package works.nessie.chat

import android.text.format.DateFormat
import org.json.JSONObject
import works.nessie.ui.*
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** A time today, or a day and a time: how ticket work says when. */
internal fun ticketClock(session: PageSession, raw: String): String {
    val date = parseTime(raw) ?: return ""
    val locale = session.copy.locale
    val day = SimpleDateFormat("yyyyMMdd", Locale.ROOT)
    val skeleton = if (day.format(date) == day.format(Date())) "jm" else "dMMMjm"
    return SimpleDateFormat(DateFormat.getBestDateTimePattern(locale, skeleton), locale).format(date)
}

/**
 * How ticket work reads to the people on a project: the web's `ticket-work-presentation.ts`. The chip
 * in the ticket sheet, the dot on a board card and a column's badge all say the same state in the same
 * words. None of it names a machine.
 */
internal object TicketWorkWords {
    private const val UI = "triggers.ticket.workUi."

    /** The skip reasons a refused move back is told of. */
    private val reentrySkipReasons =
        setOf("agent_origin", "token_origin", "source_origin", "system_origin", "not_board_editor")

    fun isLive(status: String): Boolean = status in setOf("queued", "active", "parked", "waiting_machine")

    private fun ui(session: PageSession, key: String, vararg values: Pair<String, Any?>) =
        session.ticket(UI + key, *values)

    fun status(session: PageSession, status: String): String = ui(session, "status.$status")
    fun reason(session: PageSession, reason: String): String? =
        reason.takeIf(String::isNotEmpty)?.let { ui(session, "reason.$it") }

    /** Somebody's own assistant, attributed to its owner as every ticket surface does. */
    fun delegatedName(session: PageSession, owner: JSONObject): String {
        val name = owner.text("name").ifEmpty { session.ticket("common.delegatedTicket.formerMember") }
        return session.ticket("common.delegatedTicket.identity", "name" to name)
    }

    /** The colour of the dot beside the agent: a state in a tone. */
    fun tone(status: String): NessieTone = when (status) {
        "queued", "waiting_machine" -> NessieTone.Warning
        "active" -> NessieTone.Success
        "parked" -> NessieTone.Info
        "failed" -> NessieTone.Danger
        else -> NessieTone.Neutral
    }

    /** "CTO · working · started 14:05" */
    fun headline(session: PageSession, record: JSONObject): String = ui(
        session, if (record.optBoolean("goalEnabled") && record.text("status") == "active") {
            "goalHeadline"
        } else "headline",
        "agent" to record.obj("agent").text("name"),
        "status" to status(session, record.text("status")),
        "time" to ticketClock(session, record.text("startedAt")),
    )

    /** A refused move back that left this record parked, if the ticket's newest skip is one. */
    fun refusedReentry(record: JSONObject, lastSkip: JSONObject?): JSONObject? = lastSkip?.takeIf {
        record.text("status") == "parked" && it.optBoolean("reentry") &&
            it.text("triggerId") == record.text("triggerId")
    }

    /** Live work that waits for a machine, in the chip's words. */
    private fun machineWait(session: PageSession, record: JSONObject): String? {
        val offline = record.text("machineOfflineSince")
        val since = if (offline.isEmpty()) "" else ui(session, "since", "time" to ticketClock(session, offline))
        val state = record.text("stateReason")
        if (record.text("status") == "queued") {
            val why = state.takeIf { it in setOf("queued_no_free_machine", "queued_machines_offline") }
                ?.let { reason(session, it) }
            val position = record.optInt("queuePosition")
            return when {
                position > 0 && why != null ->
                    ui(session, "queuePositionReason", "position" to position, "reason" to why)
                position > 0 -> ui(session, "queuePosition", "position" to position)
                why != null -> ui(session, "queueReason", "reason" to why)
                else -> ui(session, "queuedForMachine")
            }
        }
        if (record.text("status") != "waiting_machine") return null
        return when (state) {
            "machine_offline" -> ui(session, "machineOffline", "since" to since)
            "machine_access_not_set_up" -> ui(session, "machineAccessNotSetUp")
            "machine_access_suspended" -> ui(session, "machineAccessSuspended")
            else -> null
        }
    }

    /** The line under the headline: why it stopped, or why it waits. */
    fun stateLine(session: PageSession, record: JSONObject, lastSkip: JSONObject?): String? {
        val why = record.text("stateReason")
        val endedAt = record.text("endedAt")
        val ended = if (endedAt.isEmpty()) "" else ui(session, "endedAt", "time" to ticketClock(session, endedAt))
        val state = record.text("status")
        val remedy = ui(session, "limitRemedy")
        when {
            why == "limit_wakes" ->
                return session.ticketCount(UI + "stoppedWakes", record.optInt("wakeCount"), "remedy" to remedy)
            why == "limit_hours" -> return ui(session, "stoppedHours", "remedy" to remedy)
            why == "limit_cost" -> return ui(session, "stoppedCost", "remedy" to remedy)
            why == "limit_daily" -> return ui(session, "stoppedDaily")
            why == "machine_access_ended" && !isLive(state) -> return ui(session, "machineAccessEnded")
        }
        refusedReentry(record, lastSkip)?.let { return skipSentence(session, it.text("reason"), true) }
        if (state == "parked") return ui(session, "parkedInReview")
        machineWait(session, record)?.let { return it }
        val named = reason(session, why) ?: return null
        val capitalised = named.replaceFirstChar { it.titlecase(session.copy.locale) }
        return ui(session, "stateReasonLine", "reason" to capitalised, "time" to ended)
    }

    /** "Ran without a machine: …": the stable refusal reason, never server English. */
    fun machineRefusal(session: PageSession, record: JSONObject): String? {
        val refusal = record.optJSONObject("machineRefusal") ?: return null
        if (!isLive(record.text("status"))) return null
        return session.ticket("triggers.ticket.delivery.machineRefusal.${refusal.text("reason")}")
    }

    /** What one `work_*` row says happened, and why. */
    private fun historyPhrase(session: PageSession, entry: JSONObject): String {
        val raw = entry.text("reason")
        val why = reason(session, raw)
        fun history(key: String, vararg values: Pair<String, Any?>) = ui(session, "history.$key", *values)
        fun waiting(key: String): String {
            val what = ui(session, if (raw == "machine_offline") "machineReconnect" else "machineAccess")
            return history(key, "what" to what)
        }
        val offlineBefore = entry.text("previousReason") == "machine_offline"
        val status = entry.text("status")
        return when (entry.text("eventType")) {
            "work_started" -> when (status) {
                "queued" -> history("startedQueued")
                "waiting_machine" -> waiting("startedWaiting")
                else -> history("started")
            }
            "work_queued" -> if (offlineBefore) {
                val because = why?.let { history("because").replace("{{reason}}", it) }.orEmpty()
                history("queuedAfterOffline", "reason" to because)
            } else why?.let { history("queuedReason", "reason" to it) } ?: history("queued")
            "work_paused" -> why?.let { history("pausedReason", "reason" to it) } ?: history("parked")
            "work_resumed" -> when {
                offlineBefore -> history("resumedOnline")
                status == "queued" -> history("resumedQueued")
                status == "waiting_machine" -> waiting("resumedWaiting")
                else -> history("resumed")
            }
            "work_ended" -> why?.let { history("endedReason", "reason" to it) } ?: history("ended")
            else -> entry.text("eventType")
        }
    }

    /** One row of the chip's history: "14:32 · CTO started work · by Alice". */
    fun historyLine(session: PageSession, entry: JSONObject): String {
        val who = entry.optJSONObject("delegatedOwner")?.let { delegatedName(session, it) }
            ?: entry.text("agentName")
        val byName = entry.optJSONObject("byDelegatedOwner")?.let { delegatedName(session, it) }
            ?: entry.text("byName")
        val by = if (entry.text("byName").isEmpty()) "" else ui(session, "history.by", "name" to byName)
        return ui(
            session, "history.line", "time" to ticketClock(session, entry.text("at")),
            "what" to who + " " + historyPhrase(session, entry), "by" to by,
        )
    }

    /** "Last woken 14:32 by a comment". */
    fun wakeLine(session: PageSession, record: JSONObject): String? {
        val at = record.text("lastWakeAt")
        val why = record.text("lastWakeReason")
        if (at.isEmpty() || why.isEmpty()) return null
        return ui(
            session, "lastWoken", "time" to ticketClock(session, at),
            "reason" to session.ticket("triggers.ticket.delivery.wakeReasons.$why"),
        )
    }

    /** "Checking back at 14:35 — waiting for CI": the agent's pending reminder. */
    fun reminderLine(session: PageSession, reminder: JSONObject): String = ui(
        session, "checkingBack", "time" to ticketClock(session, reminder.text("dueAt")),
        "note" to reminder.text("note"),
    )

    /** A question pauses quiet wakes until a person answers. */
    fun questionLine(session: PageSession, record: JSONObject): String? =
        record.text("awaitingAnswerAt").takeIf(String::isNotEmpty)
            ?.let { ui(session, "waitingAnswer", "time" to ticketClock(session, it)) }

    /** A move that started or resumed nothing, and why. */
    fun skipSentence(session: PageSession, reason: String, reentry: Boolean): String {
        val again = if (reentry && reason in reentrySkipReasons) "reentry." else "skipped."
        return session.ticket("triggers.ticket.delivery.$again$reason")
    }

    /** An assignment rule that no longer starts anything, said beside its name. */
    fun inactiveRuleLabel(session: PageSession, rule: JSONObject): String = when {
        rule.optBoolean("removed") -> session.ticket("triggers.detail.ticketTriggerRemoved")
        rule.text("status") == "error" -> session.ticket("triggers.status.error")
        rule.text("status") == "needs_reauthorization" -> session.ticket("triggers.status.needsReauthorization")
        else -> session.ticket("triggers.status.paused")
    }

    /** What a card says of the agent on it: "{{agent}} · {{status}}{{reason}}". */
    fun cardLabel(session: PageSession, work: JSONObject): String {
        val why = reason(session, work.text("stateReason"))?.let { " — $it" }.orEmpty()
        return ui(
            session, "cardLabel", "agent" to work.text("agentName"),
            "status" to status(session, work.text("status")), "reason" to why,
        )
    }
}
