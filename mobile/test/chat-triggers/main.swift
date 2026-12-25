// Host check of what a trigger's row says about when it runs and how it stands (ConversationTriggerFacts.swift).
// Built and run by the `native-chat` runner's `chat-triggers` suite; it needs no simulator and no app.
import Foundation

var failures = 0

func expect(_ condition: Bool, _ message: String, line: Int = #line) {
  if !condition {
    failures += 1
    print("FAIL line \(line): \(message)")
  }
}

// The catalogue as the check reads it: the words the cases below fill, and each other word as its own key.
let dayKeys = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
let templates = [
  "schedule.everyDayAt": "Every day at {{time}}",
  "schedule.everyMinutes": "Every {{count}} minutes",
  "schedule.everyHourAtPast": "Every hour at {{minute}} minutes past",
  "schedule.everyDays": "Every {{days}}",
  "schedule.daysAt": "{{days}} at {{time}}",
  "schedule.monthlyOrdinal": "On the {{ordinal}} of every month at {{time}}",
  "schedule.ordinal": "{{day}}{{suffix}}",
  "schedule.withTimezone": "{{schedule}} ({{timezone}})",
  "statusSentences.trigger.active.label": "On",
  "statusSentences.trigger.paused.label": "Turned off",
  "statusSentences.trigger.error.label": "Error",
  "statusSentences.trigger.needs_reauthorization.label": "Needs attention",
  "statusSentences.trigger.done.label": "Done",
  "statusSentences.trigger.watch.watching.label": "Watching",
  "statusSentences.trigger.watch.arrived.label": "Arrived",
  "statusSentences.trigger.watch.ended.label": "Ended",
  "circuit.paused": "Paused after 3 failures",
  "circuit.count": "Consecutive failures · {{count}}",
  "circuit.errors.agent_run_failed": "The scheduled agent run failed.",
  "health.memberInactive": "The person who authorised this trigger is no longer an active member "
    + "of the organisation.",
  "runState.running": "Running",
  "runState.runningCount": "{{count}} running",
  "runState.failed": "Failed",
  "runState.cancelled": "Cancelled",
  "summary.manual": "Fires only when started manually",
  "summary.everyMinutes": "Every {{count}} min",
  "summary.once": "Once {{time}}",
  "summary.onEvents": "On {{events}}",
  "emailReceived.label": "Email received",
  "watch.summary.email": "An email, watched until {{date}}",
  "relative.inMinutes": "in {{count}} min",
  "relative.hoursAgo": "{{count}} h ago"
]

func localizedText(_ key: String, table: String) -> String {
  if table == "Triggers", key.hasPrefix("schedule.days."),
    let day = dayKeys.firstIndex(of: String(key.dropFirst("schedule.days.".count))) {
    return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day]
  }
  return table == "Triggers" ? templates[key] ?? key : key
}

func chatLocale() -> Locale { Locale(identifier: "en-GB") }

func chatDate(_ text: String) -> Date? { try? Date.ISO8601FormatStyle().parse(text) }

func trigger(_ json: String) -> ChatValue {
  let decoded = try? JSONDecoder().decode(ChatValue.self, from: Data(json.utf8))
  precondition(decoded != nil, "the check's own JSON does not read")
  return decoded ?? .null
}

func schedule(_ expression: String, zone: String? = nil, _ language: String = "en-GB") -> String {
  ConversationTriggerFacts.schedule(expression, zone: zone, locale: Locale(identifier: language))
}

// A repeating schedule in words, as admin/src/lib/schedule-words.ts writes it.
expect(schedule("0 9 * * *") == "Every day at 09:00", "every day at a time")
let quarter = schedule("*/15 * * * *", zone: " Europe/Prague ")
expect(quarter == "Every 15 minutes (Europe/Prague)", "every so many minutes, with its zone")
expect(schedule("30 * * * *") == "Every hour at 30 minutes past", "every hour past the minute")
expect(schedule("30 8 * * 1,3") == "Every Mon and Wed at 08:30", "named days")
expect(schedule("30 8 * * 1,1") == "Every Mon at 08:30", "a day named twice is named once")
expect(schedule("0 9 * * 1-5") == "schedule.weekdays at 09:00", "weekdays")
expect(schedule("0 9 * * 6,0") == "schedule.weekends at 09:00", "weekends")
expect(schedule("0 9 1 * *") == "On the 1st of every month at 09:00", "the first")
expect(schedule("0 9 22 * *") == "On the 22nd of every month at 09:00", "the twenty-second")
expect(schedule("0 9 13 * *") == "On the 13th of every month at 09:00", "the thirteenth takes th")
expect(schedule("0 9 3 * *", "cs") == "On the 3. of every month at 09:00", "Czech writes a full stop")
expect(schedule("0 9 1 * *", "fr") == "On the 1er of every month at 09:00", "French writes premier")
expect(schedule("0 9 1 2 *") == "schedule.custom", "a month of its own is left to the custom editor")
expect(schedule("0 9 *") == "schedule.custom", "four fields")
expect(schedule("61 9 * * *") == "schedule.custom", "a minute that does not read")

let now = Date()
func within(_ minutes: Double) -> String {
  ISO8601DateFormatter().string(from: now.addingTimeInterval(minutes * 60))
}
expect(ConversationTriggerFacts.relative(within(5), now: now) == "in 5 min", "soon")
expect(ConversationTriggerFacts.relative(within(-180), now: now) == "3 h ago", "hours ago")
expect(ConversationTriggerFacts.relative(within(0.4), now: now) == "relative.soon", "less than a minute ahead")
expect(ConversationTriggerFacts.relative("yesterday", now: now) == nil, "a time that does not read")

typealias Facts = ConversationTriggerFacts
let turnedOn = Facts.State(label: "On", tone: .success)
let turnedOff = Facts.State(label: "Turned off", tone: .warning)

// How it stands, as lib/status-sentences.ts words it.
expect(Facts.state(trigger(#"{"status":"active"}"#)) == turnedOn, "on")
expect(Facts.state(trigger(#"{"status":"paused"}"#)) == turnedOff, "turned off")
expect(
  Facts.state(trigger(#"{"status":"error"}"#)) == Facts.State(label: "Error", tone: .danger), "error")
expect(
  Facts.state(trigger(#"{"status":"needs_reauthorization"}"#)) == Facts.State(label: "Needs attention", tone: .warning),
  "attention")
expect(
  Facts.state(trigger(#"{"status":"active","done":true}"#)) == Facts.State(label: "Done", tone: .neutral),
  "a spent one-off is done")
// A watch by its own state; one turned off still watches, and its status says why.
let watching = #"{"watchState":"watching"}"#
expect(
  Facts.state(trigger(#"{"status":"active","watchState":"watching"}"#)) == Facts.State(label: "Watching", tone: .info),
  "watching")
expect(
  Facts.state(trigger(#"{"status":"paused","watchState":"watching"}"#)) == turnedOff, "off, still watching")
expect(
  Facts.state(trigger(#"{"status":"paused","watchState":"arrived"}"#)) == Facts.State(label: "Arrived", tone: .success),
  "arrived")
expect(
  Facts.state(trigger(#"{"status":"error","watchState":"ended"}"#)) == Facts.State(label: "Ended", tone: .neutral),
  "ended")
expect(
  Facts.state(trigger(#"{"status":"active","scheduledFailures":{"paused":true}}"#))
    == Facts.State(label: "Paused after 3 failures", tone: .danger),
  "stopped by repeated failures")
let failedTwice = Facts.failures(trigger(#"{"scheduledFailures":{"count":2}}"#))
expect(failedTwice == "Consecutive failures · 2", "failures in a row")
expect(Facts.failures(trigger(#"{"scheduledFailures":{"count":0}}"#)) == nil, "no failure to count")
let left = "The person who authorised this trigger is no longer an active member of the organisation."
expect(
  Facts.health(trigger(#"{"scheduledFailures":{"lastError":"agent_run_failed"}}"#))
    == "The scheduled agent run failed.",
  "the failure itself")
expect(Facts.health(trigger(#"{"healthReason":"member_inactive"}"#)) == left, "a known reason")
expect(
  Facts.health(trigger(#"{"healthReason":"new_code","healthDetail":"Stated by the server"}"#))
    == "Stated by the server",
  "a reason this build does not know")
expect(Facts.health(trigger(#"{"healthReason":"new_code"}"#)) == "health.stopped", "nothing stated")
expect(Facts.health(trigger(#"{"status":"active"}"#)) == nil, "nothing wrong")

// What a run is doing, as TriggerRunState.tsx shows it.
expect(
  Facts.runState(trigger(#"{"running":[{"runId":"r"}],"lastOutcome":null}"#))
    == Facts.State(label: "Running", tone: .accent),
  "one run going")
let twice = #"{"running":[{"runId":"r"},{"runId":"s"}]}"#
expect(Facts.runState(trigger(twice))?.label == "2 running", "two runs going")
expect(
  Facts.runState(trigger(#"{"running":[],"lastOutcome":"failed"}"#)) == Facts.State(label: "Failed", tone: .danger),
  "the last run failed")
let cancelled = Facts.State(label: "Cancelled", tone: .neutral)
expect(Facts.runState(trigger(#"{"running":[],"lastOutcome":"cancelled"}"#)) == cancelled, "the last run was cancelled")
expect(Facts.runState(trigger(#"{"running":[],"lastOutcome":null}"#)) == nil, "no outcome to state")
expect(Facts.runState(.null) == nil, "nothing read")

// When it runs, as getScheduleSummary says it.
func summary(_ json: String) -> String {
  Facts.summary(trigger(json), locale: Locale(identifier: "en-GB"), now: now)
}
let scheduled = #"{"type":"scheduled","status":"active","config":{"cron":"0 9 * * *"}}"#
expect(summary(scheduled) == "Every day at 09:00", "a schedule")
let interval = #"{"type":"interval","status":"active","config":{"interval_minutes":20}}"#
expect(summary(interval) == "Every 20 min", "an interval")
let unset = #"{"type":"interval","status":"active","config":{}}"#
expect(summary(unset) == "summary.intervalUnset", "no interval")
let manual = #"{"type":"manual","status":"active"}"#
expect(summary(manual) == "Fires only when started manually", "manual")
expect(
  summary(#"{"type":"event","status":"active","config":{"events":["comms.email.received"]}}"#) == "Email received",
  "email received")
let open = #"{"type":"event","status":"active","config":{"events":["a","b"]}}"#
expect(summary(open) == "On a, b", "open events")
let watched = #"{"type":"event","status":"active","watchState":"watching","config":"#
  + #"{"watch":{"source":"email","until":"2026-12-24T10:00:00Z"}}}"#
expect(summary(watched) == "An email, watched until 24 Dec 2026", "a watch")
let oneOff = #"{"type":"scheduled","status":"active","nextRunAt":"\#(within(90))"}"#
expect(summary(oneOff) == "Once relative.inHours", "a one-off")
let unscheduled = #"{"type":"scheduled","status":"active"}"#
expect(summary(unscheduled) == "summary.oneOffUnscheduled", "a one-off with no time")
let spent = #"{"type":"scheduled","status":"active","done":true}"#
expect(summary(spent) == "summary.oneOff", "a spent one-off")

if failures == 0 {
  print("chat-triggers: all checks passed")
} else {
  print("chat-triggers: \(failures) failed")
  exit(1)
}
