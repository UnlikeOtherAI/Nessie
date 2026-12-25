package works.nessie.chat

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import works.nessie.ui.NessieTone
import java.text.DateFormat
import java.util.Date
import java.util.Locale

/** What a trigger's row says, as the web says it: `lib/schedule-words.ts`, `trigger-presentation.ts` and the row. */
class TriggerFactsTest {
    private val dayKeys = listOf("schedule.days.sunday", "schedule.days.monday", "schedule.days.tuesday",
        "schedule.days.wednesday", "schedule.days.thursday", "schedule.days.friday", "schedule.days.saturday")
    private val templates = mapOf(
        "schedule.everyDayAt" to "Every day at {{time}}",
        "schedule.everyMinutes" to "Every {{count}} minutes",
        "schedule.everyHourAtPast" to "Every hour at {{minute}} minutes past",
        "schedule.everyDays" to "Every {{days}}",
        "schedule.daysAt" to "{{days}} at {{time}}",
        "schedule.monthlyOrdinal" to "On the {{ordinal}} of every month at {{time}}",
        "schedule.ordinal" to "{{day}}{{suffix}}",
        "schedule.withTimezone" to "{{schedule}} ({{timezone}})",
        "statusSentences.trigger.active.label" to "On",
        "statusSentences.trigger.paused.label" to "Turned off",
        "statusSentences.trigger.error.label" to "Error",
        "statusSentences.trigger.needs_reauthorization.label" to "Needs attention",
        "statusSentences.trigger.done.label" to "Done",
        "statusSentences.trigger.watch.watching.label" to "Watching",
        "statusSentences.trigger.watch.arrived.label" to "Arrived",
        "statusSentences.trigger.watch.ended.label" to "Ended",
        "circuit.paused" to "Paused after 3 failures",
        "circuit.count" to "Consecutive failures · {{count}}",
        "circuit.errors.agent_run_failed" to "The scheduled agent run failed.",
        "health.memberInactive" to "The person who authorised this trigger is no longer an active member " +
            "of the organisation.",
        "runState.running" to "Running",
        "runState.runningCount" to "{{count}} running",
        "runState.failed" to "Failed",
        "runState.cancelled" to "Cancelled",
        "summary.manual" to "Fires only when started manually",
        "summary.everyMinutes" to "Every {{count}} min",
        "summary.once" to "Once {{time}}",
        "summary.onEvents" to "On {{events}}",
        "emailReceived.label" to "Email received",
        "watch.summary.email" to "An email, watched until {{date}}",
        "relative.inMinutes" to "in {{count}} min",
        "relative.hoursAgo" to "{{count}} h ago",
    )

    /** The catalogue as the check reads it: the words the cases fill, and each other word as its own key. */
    private fun speech(language: String = "en-GB") = TriggerSpeech(Locale.forLanguageTag(language), { key, values ->
        val day = dayKeys.indexOf(key)
        val names = listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")
        val template = if (day >= 0) names[day] else templates[key] ?: key
        values.entries.fold(template) { text, (name, value) -> text.replace("{{$name}}", value) }
    }, { it.joinToString(" and ") })

    private fun schedule(expression: String, zone: String? = null, language: String = "en-GB") =
        TriggerFacts.schedule(expression, zone, speech(language))

    @Test fun putsARepeatingScheduleInWords() {
        assertEquals("Every day at 09:00", schedule("0 9 * * *"))
        assertEquals("Every 15 minutes (Europe/Prague)", schedule("*/15 * * * *", " Europe/Prague "))
        assertEquals("Every hour at 30 minutes past", schedule("30 * * * *"))
        assertEquals("Every Mon and Wed at 08:30", schedule("30 8 * * 1,3"))
        assertEquals("Every Mon at 08:30", schedule("30 8 * * 1,1"))
        assertEquals("schedule.weekdays at 09:00", schedule("0 9 * * 1-5"))
        assertEquals("schedule.weekends at 09:00", schedule("0 9 * * 6,0"))
        assertEquals("On the 1st of every month at 09:00", schedule("0 9 1 * *"))
        assertEquals("On the 22nd of every month at 09:00", schedule("0 9 22 * *"))
        assertEquals("On the 13th of every month at 09:00", schedule("0 9 13 * *"))
        assertEquals("On the 3. of every month at 09:00", schedule("0 9 3 * *", language = "cs"))
        assertEquals("On the 1er of every month at 09:00", schedule("0 9 1 * *", language = "fr"))
        assertEquals("schedule.custom", schedule("0 9 1 2 *"))
        assertEquals("schedule.custom", schedule("0 9 *"))
        assertEquals("schedule.custom", schedule("61 9 * * *"))
    }

    @Test fun saysAMomentShortly() {
        val now = Date()
        fun within(minutes: Long) = wireTime(Date(now.time + minutes * 60_000))
        assertEquals("in 5 min", TriggerFacts.relative(within(5), now, speech()))
        assertEquals("3 h ago", TriggerFacts.relative(within(-180), now, speech()))
        assertEquals("relative.soon", TriggerFacts.relative(wireTime(Date(now.time + 20_000)), now, speech()))
        assertEquals("relative.now", TriggerFacts.relative(wireTime(Date(now.time - 20_000)), now, speech()))
        assertNull(TriggerFacts.relative("yesterday", now, speech()))
    }

    @Test fun namesTheStateTheFailuresAndTheHealth() {
        val words = speech()
        fun state(json: String) = TriggerFacts.state(JSONObject(json), words)
        val on = TriggerFacts.State("On", NessieTone.Success)
        val off = TriggerFacts.State("Turned off", NessieTone.Warning)
        assertEquals(on, state("""{"status":"active"}"""))
        assertEquals(off, state("""{"status":"paused"}"""))
        assertEquals(TriggerFacts.State("Error", NessieTone.Danger), state("""{"status":"error"}"""))
        assertEquals(
            TriggerFacts.State("Needs attention", NessieTone.Warning),
            state("""{"status":"needs_reauthorization"}"""),
        )
        assertEquals(TriggerFacts.State("Done", NessieTone.Neutral), state("""{"status":"active","done":true}"""))
        // A watch by its own state; one turned off still watches, and its status says why.
        assertEquals(
            TriggerFacts.State("Watching", NessieTone.Info),
            state("""{"status":"active","watchState":"watching"}"""),
        )
        assertEquals(off, state("""{"status":"paused","watchState":"watching"}"""))
        assertEquals(
            TriggerFacts.State("Arrived", NessieTone.Success),
            state("""{"status":"paused","watchState":"arrived"}"""),
        )
        assertEquals(
            TriggerFacts.State("Ended", NessieTone.Neutral),
            state("""{"status":"error","watchState":"ended"}"""),
        )
        assertEquals(
            TriggerFacts.State("Paused after 3 failures", NessieTone.Danger),
            state("""{"status":"active","scheduledFailures":{"paused":true}}"""),
        )
        assertEquals(
            "Consecutive failures · 2",
            TriggerFacts.failures(JSONObject("""{"scheduledFailures":{"count":2}}"""), words),
        )
        assertNull(TriggerFacts.failures(JSONObject("""{"scheduledFailures":{"count":0}}"""), words))
        assertEquals(
            "The scheduled agent run failed.",
            TriggerFacts.health(JSONObject("""{"scheduledFailures":{"lastError":"agent_run_failed"}}"""), words),
        )
        assertEquals(
            "The person who authorised this trigger is no longer an active member of the organisation.",
            TriggerFacts.health(JSONObject("""{"healthReason":"member_inactive"}"""), words),
        )
        assertEquals(
            "Stated by the server",
            TriggerFacts.health(
                JSONObject("""{"healthReason":"new_code","healthDetail":"Stated by the server"}"""), words
            ),
        )
        assertEquals("health.stopped", TriggerFacts.health(JSONObject("""{"healthReason":"new_code"}"""), words))
        assertNull(TriggerFacts.health(JSONObject("""{"status":"active"}"""), words))
    }

    @Test fun saysWhatARunIsDoingAndWhenATriggerRuns() {
        val words = speech()
        fun state(json: String) = TriggerFacts.runState(JSONObject(json), words)
        val one = """{"running":[{"runId":"r"}],"lastOutcome":null}"""
        assertEquals(TriggerFacts.State("Running", NessieTone.Accent), state(one))
        assertEquals("2 running", state("""{"running":[{"runId":"r"},{"runId":"s"}]}""")?.label)
        val failed = """{"running":[],"lastOutcome":"failed"}"""
        assertEquals(TriggerFacts.State("Failed", NessieTone.Danger), state(failed))
        assertEquals(
            TriggerFacts.State("Cancelled", NessieTone.Neutral),
            state("""{"running":[],"lastOutcome":"cancelled"}"""),
        )
        assertNull(state("""{"running":[],"lastOutcome":null}"""))
        assertNull(TriggerFacts.runState(null, words))

        fun summary(json: String) = TriggerFacts.summary(JSONObject(json), words)
        val scheduled = """{"type":"scheduled","status":"active","config":{"cron":"0 9 * * *"}}"""
        assertEquals("Every day at 09:00", summary(scheduled))
        val interval = """{"type":"interval","status":"active","config":{"interval_minutes":20}}"""
        assertEquals("Every 20 min", summary(interval))
        assertEquals("summary.intervalUnset", summary("""{"type":"interval","status":"active","config":{}}"""))
        assertEquals("Fires only when started manually", summary("""{"type":"manual","status":"active"}"""))
        assertEquals(
            "Email received",
            summary("""{"type":"event","status":"active","config":{"events":["comms.email.received"]}}"""),
        )
        assertEquals("On a, b", summary("""{"type":"event","status":"active","config":{"events":["a","b"]}}"""))
        val day = DateFormat.getDateInstance(DateFormat.MEDIUM, Locale.forLanguageTag("en-GB"))
            .format(parseTime("2026-12-24T10:00:00Z")!!)
        assertEquals(
            "An email, watched until $day",
            summary("""{"type":"event","status":"active","watchState":"watching","""
                + """"config":{"watch":{"source":"email","until":"2026-12-24T10:00:00Z"}}}}"""),
        )
        assertEquals("summary.oneOffUnscheduled", summary("""{"type":"scheduled","status":"active"}"""))
        assertEquals("summary.oneOff", summary("""{"type":"scheduled","status":"active","done":true}"""))
    }

    @Test fun knowsAWatchAnEmailTriggerAndAManagedName() {
        val words = speech()
        val watch = JSONObject("""{"type":"event","status":"active","watchState":"watching"}""")
        assertTrue(TriggerFacts.isWatch(watch))
        assertFalse(TriggerFacts.isSettledWatch(watch))
        assertTrue(TriggerFacts.isSettledWatch(JSONObject("""{"watchState":"ended"}""")))
        val received = """{"type":"event","config":{"events":["comms.email.received"]}}"""
        assertTrue(TriggerFacts.isEmailReceived(JSONObject(received)))
        val open = """{"type":"event","config":{"events":["a","b"]}}"""
        assertFalse(TriggerFacts.isEmailReceived(JSONObject(open)))
        assertEquals(
            "managedSource.inbound",
            TriggerFacts.managedName(JSONObject("""{"config":{"managedMailSource":"agent-email.inbound"}}"""), words),
        )
        assertNull(TriggerFacts.managedName(JSONObject("""{"config":{}}"""), words))
    }
}
