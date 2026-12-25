import Foundation

/// A word of `Triggers.xcstrings`, with its `{{placeholders}}` filled: what a conversation's Triggers
/// section says about one trigger.
func triggerWord(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Triggers")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// What one trigger's row says, as the web's row says it (`AgentTriggerRow.tsx`,
/// `trigger-presentation.ts`, `lib/schedule-words.ts` and `lib/status-sentences.ts`). Somebody who
/// cannot open the trigger's page learns from the row alone when it runs, what it does and how it stands.
enum ConversationTriggerFacts {
  /// The tone a status is drawn in, by the name `NessieTone` gives it.
  enum Tone: String { case neutral, accent, info, success, warning, danger }

  /// A status in a word, and the tone it is drawn in.
  struct State: Equatable {
    let label: String
    let tone: Tone
  }

  // MARK: - When it runs

  /// A repeating schedule in words, with its time zone when one is named: "Every day at 09:00 (Europe/Prague)".
  static func schedule(_ expression: String, zone: String?, locale: Locale) -> String {
    let fields = expression.trimmingCharacters(in: .whitespaces).split { $0.isWhitespace }.map(String.init)
    let named = fields.count == 5 ? describe(fields, locale: locale) : nil
    let words = named ?? triggerWord("schedule.custom")
    guard let zone = zone?.trimmingCharacters(in: .whitespaces), !zone.isEmpty else { return words }
    return triggerWord("schedule.withTimezone", ["schedule": words, "timezone": zone])
  }

  /// The five fields of a schedule the web puts into words; nil for one it leaves as "on a repeating schedule".
  private static func describe(_ fields: [String], locale: Locale) -> String? {
    let minute = fields[0], hour = fields[1], dayOfMonth = fields[2], month = fields[3], dayOfWeek = fields[4]
    let anyDay = dayOfMonth == "*" && month == "*" && dayOfWeek == "*"
    if hour == "*", anyDay, minute == "*" || step(minute) != nil {
      let every = step(minute) ?? 1
      return every == 1 ? triggerWord("schedule.everyMinute")
        : triggerWord("schedule.everyMinutes", ["count": String(every)])
    }
    guard let past = whole(minute, 0...59) else { return nil }
    if hour == "*", anyDay {
      return past == 0 ? triggerWord("schedule.everyHourOnTheHour")
        : triggerWord("schedule.everyHourAtPast", ["minute": String(past)])
    }
    if let hours = step(hour), anyDay {
      let every = hours == 1 ? triggerWord("schedule.everyHour")
        : triggerWord("schedule.everyHours", ["count": String(hours)])
      return past == 0 ? every : triggerWord("schedule.withMinutePast", ["schedule": every, "minute": String(past)])
    }
    guard let ofClock = whole(hour, 0...23), month == "*" else { return nil }
    let time = String(format: "%02d:%02d", ofClock, past)
    if dayOfMonth == "*", dayOfWeek == "*" { return triggerWord("schedule.everyDayAt", ["time": time]) }
    if dayOfMonth == "*" {
      guard let days = weekdays(dayOfWeek, locale: locale) else { return nil }
      return triggerWord("schedule.daysAt", ["days": days, "time": time])
    }
    if dayOfWeek == "*", let day = whole(dayOfMonth, 1...31) {
      return triggerWord("schedule.monthlyOrdinal", ["ordinal": ordinal(day, locale: locale), "time": time])
    }
    return nil
  }

  /// A field that is one or two digits inside `range`.
  private static func whole(_ field: String, _ range: ClosedRange<Int>) -> Int? {
    guard (1...2).contains(field.count), field.allSatisfy({ ("0"..."9").contains($0) }),
      let value = Int(field), range.contains(value)
    else { return nil }
    return value
  }

  /// `*/15`: every so many. Nil for any other field.
  private static func step(_ field: String) -> Int? {
    guard field.hasPrefix("*/") else { return nil }
    return whole(String(field.dropFirst(2)), 0...99)
  }

  /// Which days of the week, in words. Nil for a field the web leaves to its custom editor.
  private static func weekdays(_ field: String, locale: Locale) -> String? {
    if field == "1-5" { return triggerWord("schedule.weekdays") }
    if ["0,6", "6,0", "6-7"].contains(field) { return triggerWord("schedule.weekends") }
    var names: [String] = []
    for part in field.split(separator: ",", omittingEmptySubsequences: false) {
      guard let number = whole(String(part), 0...7) else { return nil }
      let name = dayWord(number % 7)
      if !names.contains(name) { names.append(name) }
    }
    return triggerWord("schedule.everyDays", ["days": names.formatted(.list(type: .and).locale(locale))])
  }

  /// A day of the week, from Sunday as 0.
  private static func dayWord(_ day: Int) -> String {
    switch day {
    case 0: return triggerWord("schedule.days.sunday")
    case 1: return triggerWord("schedule.days.monday")
    case 2: return triggerWord("schedule.days.tuesday")
    case 3: return triggerWord("schedule.days.wednesday")
    case 4: return triggerWord("schedule.days.thursday")
    case 5: return triggerWord("schedule.days.friday")
    default: return triggerWord("schedule.days.saturday")
    }
  }

  /// The day of a month as the language writes an ordinal: "3rd", "1er", "3.".
  private static func ordinal(_ day: Int, locale: Locale) -> String {
    let suffix: String
    switch locale.language.languageCode?.identifier {
    case "en":
      let tens = day % 100
      let short = ["th", "st", "nd", "rd"]
      suffix = (11...13).contains(tens) ? "th" : (day % 10 < short.count ? short[day % 10] : "th")
    case "fr": suffix = day == 1 ? "er" : "e"
    case "de", "cs": suffix = "."
    default: suffix = "º"
    }
    return triggerWord("schedule.ordinal", ["day": String(day), "suffix": suffix])
  }

  /// A moment as a list writes it: the day and the time.
  static func stamp(_ raw: String, locale: Locale) -> String {
    guard let date = chatDate(raw) else { return raw }
    return date.formatted(Date.FormatStyle(date: .numeric, time: .shortened, locale: locale))
  }

  /// A moment shortly put: "in 5 min", "3 h ago". Nil for a time that does not read.
  static func relative(_ raw: String, now: Date) -> String? {
    guard let date = chatDate(raw) else { return nil }
    let ahead = date.timeIntervalSince(now) >= 0
    let minutes = Int((date.timeIntervalSince(now).magnitude / 60).rounded())
    if minutes < 1 { return triggerWord(ahead ? "relative.soon" : "relative.now") }
    if minutes < 60 {
      return triggerWord(ahead ? "relative.inMinutes" : "relative.minutesAgo", ["count": String(minutes)])
    }
    let hours = Int((Double(minutes) / 60).rounded())
    if hours < 48 { return triggerWord(ahead ? "relative.inHours" : "relative.hoursAgo", ["count": String(hours)]) }
    let days = Int((Double(hours) / 24).rounded())
    return triggerWord(ahead ? "relative.inDays" : "relative.daysAgo", ["count": String(days)])
  }

  // MARK: - What it does

  /// Whether it is an arrival watch, which is set up and changed by talking to the assistant.
  static func isWatch(_ trigger: ChatValue) -> Bool { trigger["watchState"] != .null }

  /// A watch that has finished: arrived, ran out of time, or was stopped. Nothing is left to pause.
  static func isSettledWatch(_ trigger: ChatValue) -> Bool {
    ["arrived", "ended"].contains(trigger["watchState"].text)
  }

  /// Whether it is an Email received trigger, as the web reads one.
  static func isEmailReceived(_ trigger: ChatValue) -> Bool {
    trigger["type"].text == "event" && trigger["config"]["events"].items.map(\.text) == ["comms.email.received"]
  }

  /// The source of a managed trigger, which names it in the catalogue's own words.
  static func managedName(_ trigger: ChatValue) -> String? {
    switch trigger["config"]["managedMailSource"].text {
    case "clients.reply": return triggerWord("managedSource.responder")
    case "clients.service": return triggerWord("managedSource.service")
    case "agent-email.inbound": return triggerWord("managedSource.inbound")
    default: return nil
    }
  }

  /// When a trigger runs, in one line (`getScheduleSummary`). A watch by what it waits for, a schedule in
  /// words, an event by its name.
  static func summary(_ trigger: ChatValue, locale: Locale, now: Date = Date()) -> String {
    let config = trigger["config"]
    if isWatch(trigger), !config["watch"]["until"].text.isEmpty { return watch(config["watch"], locale: locale) }
    if isEmailReceived(trigger) { return triggerWord("emailReceived.label") }
    switch trigger["type"].text {
    case "manual": return triggerWord("summary.manual")
    case "webhook":
      if config["untrustedInput"] != .null { return triggerWord("intake.name") }
      return triggerWord(config["repositorySource"] == .null ? "summary.webhook" : "repository.name")
    case "ticket_changed": return ticket(config)
    case "document_changed": return document(config)
    case "event": return event(config)
    case "interval":
      let minutes = config["interval_minutes"].count
      if minutes == 0 { return triggerWord("summary.intervalUnset") }
      return triggerWord("summary.everyMinutes", ["count": String(minutes)])
    default: break
    }
    let cron = config["cron"].text.trimmingCharacters(in: .whitespaces)
    if !cron.isEmpty { return schedule(cron, zone: config["timezone"].text, locale: locale) }
    if trigger["done"].yes { return triggerWord("summary.oneOff") }
    let next = trigger["nextRunAt"].text
    guard !next.isEmpty else { return triggerWord("summary.oneOffUnscheduled") }
    return triggerWord("summary.once", ["time": relative(next, now: now) ?? stamp(next, locale: locale)])
  }

  /// An arrival watch: what it waits for and until when (`getArrivalWatchSummary`).
  private static func watch(_ watch: ChatValue, locale: Locale) -> String {
    let until = watch["until"].text
    let day = Date.FormatStyle(date: .abbreviated, time: .omitted, locale: locale)
    let date = chatDate(until).map { $0.formatted(day) } ?? until
    if watch["source"].text == "slack" { return triggerWord("watch.summary.slack", ["date": date]) }
    let from = watch["from"].items.map(\.text).filter { !$0.isEmpty }
    guard !from.isEmpty else { return triggerWord("watch.summary.email", ["date": date]) }
    return triggerWord("watch.summary.emailFrom", ["date": date, "from": from.joined(separator: ", ")])
  }

  /// A ticket trigger: how many columns start work, or that it starts none (`getTicketTriggerSummary`).
  private static func ticket(_ config: ChatValue) -> String {
    guard !config["boardId"].text.isEmpty else { return triggerWord("summary.configNeedsAttention") }
    switch config["admission"].text {
    case "manual": return triggerWord("ticket.manual")
    case "assignment_and_column": return triggerWord("ticket.both")
    default: break
    }
    let columns = config["pickup"]["columnIds"].items.filter { !$0.text.isEmpty }.count
    switch columns {
    case 0: return triggerWord("summary.ticketNone")
    case 1: return triggerWord("summary.ticketOne")
    default: return triggerWord("summary.ticketMany", ["count": String(columns)])
    }
  }

  /// A document trigger: what it reviews, and after how quiet a while (`getDocumentTriggerSummary`).
  private static func document(_ config: ChatValue) -> String {
    let action: String
    switch config["fireOn"].text {
    case "save": action = triggerWord("document.action.save")
    case "publish": action = triggerWord("document.action.publish")
    default: return triggerWord("summary.configNeedsAttention")
    }
    guard !config["spaceId"].text.isEmpty else { return triggerWord("summary.configNeedsAttention") }
    let pages = config["pageIds"].items.filter { !$0.text.isEmpty }.count
    let labels = config["labels"].items.map(\.text).filter { !$0.isEmpty }
    let scope: String
    if pages > 0 {
      scope = triggerWord(pages == 1 ? "document.scope.pageOne" : "document.scope.pageMany", ["count": String(pages)])
    } else if !config["folderPageId"].text.isEmpty {
      scope = triggerWord("document.scope.folder", ["kinds": documentKinds(config["kinds"])])
    } else {
      scope = triggerWord("document.scope.space", ["kinds": documentKinds(config["kinds"])])
    }
    let named = labels.isEmpty ? "" : triggerWord("document.summary.labels", ["labels": labels.joined(separator: ", ")])
    return triggerWord(labels.isEmpty ? "document.summary.review" : "document.summary.reviewWithLabels",
      ["action": action, "scope": scope, "labels": named, "quiet": quiet(config["quietSeconds"].count)])
  }

  /// "documents and files", "documents", "files", as the middle of a sentence.
  private static func documentKinds(_ kinds: ChatValue) -> String {
    let names = kinds.items.map(\.text)
    if names.contains("document"), names.contains("file") { return triggerWord("document.kinds.both") }
    let word = names.contains("file") ? "document.kinds.file.label" : "document.kinds.document.label"
    return triggerWord(word).lowercased()
  }

  /// "3 s", "45 s", "1 h 30 min".
  private static func quiet(_ seconds: Int) -> String {
    if seconds < 60 { return triggerWord("document.duration.seconds", ["count": String(seconds)]) }
    let parts = [
      seconds / 3600 > 0 ? triggerWord("document.duration.hours", ["count": String(seconds / 3600)]) : nil,
      (seconds % 3600) / 60 > 0
        ? triggerWord("document.duration.minutes", ["count": String((seconds % 3600) / 60)]) : nil,
      seconds % 60 > 0 ? triggerWord("document.duration.seconds", ["count": String(seconds % 60)]) : nil
    ]
    return parts.compactMap { $0 }.joined(separator: " ")
  }

  /// An event trigger: a catalogue event by its label, open events by their names.
  private static func event(_ config: ChatValue) -> String {
    let named = config["event"].text
    if !named.isEmpty {
      let label = triggerWord("internalEvents." + named + ".label")
      return label == "internalEvents." + named + ".label" ? named : label
    }
    let events = config["events"].items.map(\.text).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }
    guard !events.isEmpty else { return triggerWord("summary.noEvents") }
    return triggerWord("summary.onEvents", ["events": events.joined(separator: ", ")])
  }

  // MARK: - How it stands

  /// The trigger's state as a pill shows it (`triggerStateSentence`): a watch by its own state, a spent
  /// one-off as done, a schedule stopped by repeated failures as the recovery it needs.
  static func state(_ trigger: ChatValue) -> State {
    if trigger["scheduledFailures"]["paused"].yes {
      return State(label: triggerWord("circuit.paused"), tone: .danger)
    }
    let watch = trigger["watchState"].text
    if !watch.isEmpty, watch != "watching" || trigger["status"].text == "active" {
      switch watch {
      case "arrived": return State(label: triggerWord("statusSentences.trigger.watch.arrived.label"), tone: .success)
      case "ended": return State(label: triggerWord("statusSentences.trigger.watch.ended.label"), tone: .neutral)
      default: return State(label: triggerWord("statusSentences.trigger.watch.watching.label"), tone: .info)
      }
    }
    if trigger["done"].yes { return State(label: triggerWord("statusSentences.trigger.done.label"), tone: .neutral) }
    switch trigger["status"].text {
    case "error": return State(label: triggerWord("statusSentences.trigger.error.label"), tone: .danger)
    case "needs_reauthorization":
      return State(label: triggerWord("statusSentences.trigger.needs_reauthorization.label"), tone: .warning)
    case "paused": return State(label: triggerWord("statusSentences.trigger.paused.label"), tone: .warning)
    case "active": return State(label: triggerWord("statusSentences.trigger.active.label"), tone: .success)
    default: return State(label: triggerWord("statusSentences.unknown.label"), tone: .neutral)
    }
  }

  /// How many runs have failed in a row, once any has (`scheduledFailures.count`).
  static func failures(_ trigger: ChatValue) -> String? {
    let count = trigger["scheduledFailures"]["count"].count
    guard count > 0 else { return nil }
    return triggerWord("circuit.count", ["count": String(count)])
  }

  /// Why a schedule has stopped, and what to do about it (`getTriggerHealthMessage`); nil while it runs.
  static func health(_ trigger: ChatValue) -> String? {
    let stopped = trigger["scheduledFailures"]["lastError"].text
    if !stopped.isEmpty {
      switch stopped {
      case "agent_run_failed": return triggerWord("circuit.errors.agent_run_failed")
      case "delivery_failed": return triggerWord("circuit.errors.delivery_failed")
      case "workflow_run_failed": return triggerWord("circuit.errors.workflow_run_failed")
      default: break
      }
    }
    let reason = trigger["healthReason"].text
    guard !reason.isEmpty else { return nil }
    let detail = trigger["healthDetail"].text
    switch reason {
    case "channel_access_lost": return triggerWord("health.channelAccessLost")
    case "agent_channel_access_lost": return triggerWord("health.agentChannelAccessLost")
    case "document_trigger_access_lost": return triggerWord("health.documentTriggerAccessLost")
    case "document_trigger_config_invalid": return triggerWord("health.documentTriggerConfigInvalid")
    case "internal_event_authority_lost": return triggerWord("health.internalEventAuthorityLost")
    case "internal_event_scope_gone": return triggerWord("health.internalEventScopeGone")
    case "internal_event_config_invalid": return triggerWord("health.internalEventConfigInvalid")
    case "launch_origin_invalid": return triggerWord("health.launchOriginInvalid")
    case "member_inactive": return triggerWord("health.memberInactive")
    case "team_unreachable": return triggerWord("health.teamUnreachable")
    case "uoa_identity_unverifiable": return triggerWord("health.uoaIdentityUnverifiable")
    default: return detail.isEmpty ? triggerWord("health.stopped") : detail
    }
  }

  /// What a run is doing, in one chip (`TriggerRunState`); nil when there is nothing to state.
  static func runState(_ activity: ChatValue) -> State? {
    let running = activity["running"].items.count
    if running > 0 {
      let word = running == 1 ? "runState.running" : "runState.runningCount"
      return State(label: triggerWord(word, ["count": String(running)]), tone: .accent)
    }
    switch activity["lastOutcome"].text {
    case "completed": return State(label: triggerWord("runState.succeeded"), tone: .success)
    case "failed": return State(label: triggerWord("runState.failed"), tone: .danger)
    case "cancelled": return State(label: triggerWord("runState.cancelled"), tone: .neutral)
    default: return nil
    }
  }
}
