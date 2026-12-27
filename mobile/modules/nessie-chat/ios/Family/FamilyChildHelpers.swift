import NessieUI
import SwiftUI

/// Helper hours as the server keeps them: days `mon`…`sun`, and wall-clock times `HH:MM` in a
/// named time zone (`packages/schemas/src/member-agent-rules.ts`).
enum FamilyHours {
  static let days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

  /// What the switch starts with: every day, seven in the morning until eight at night, here.
  static func usual() -> [String: Any] {
    ["days": days, "start": "07:00", "end": "20:00", "timeZone": TimeZone.current.identifier]
  }

  /// "07:00" as the reader's clock says it ("7:00 am").
  static func said(_ clock: String) -> String {
    date(clock).map { $0.formatted(Date.FormatStyle(locale: chatLocale()).hour().minute()) } ?? clock
  }

  /// Today at that wall-clock time, for a time picker; the day itself means nothing.
  static func date(_ clock: String) -> Date? {
    let parts = clock.split(separator: ":").compactMap { Int($0) }
    guard parts.count == 2, (0..<24).contains(parts[0]), (0..<60).contains(parts[1]) else { return nil }
    return Calendar.current.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: Date())
  }

  static func clock(_ date: Date) -> String {
    let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
    return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
  }

  /// "Mon", in the reader's language.
  static func name(_ day: String) -> String {
    guard let index = days.firstIndex(of: day) else { return day }
    var calendar = Calendar(identifier: .gregorian)
    calendar.locale = chatLocale()
    // `shortWeekdaySymbols` starts on Sunday.
    return calendar.shortStandaloneWeekdaySymbols[(index + 1) % 7]
  }
}

/// The Helpers and hours tab: which helpers this child may chat with, and the days and times
/// their helpers answer. Each tick and each change saves as it is made.
struct FamilyChildHelpers: View {
  let api: ChatAPI
  let child: FamilyChild

  @State private var allowed: ChatValue?
  @State private var hours: ChatValue?
  @State private var helpers: [NessieOption<String>] = []
  @State private var failed = false
  @State private var save: NessieSaveState = .idle
  /// Times typed that are not a window yet (start equal to end): shown, not saved.
  @State private var pending: [String: String] = [:]

  var body: some View {
    if failed { FamilyRefusalLine(text: familyText("shell.memberRules.hours.loadFailed")) }
    if let allowed, allowed["supervised"].yes, allowed["refusal"].text.isEmpty { allowedSection(allowed) }
    hoursSection
    NessieSaveStatus(save).nessiePageMargin()
      .task { await load() }
  }

  private func allowedSection(_ answer: ChatValue) -> some View {
    let ticked = Set(answer["agentIds"].items.map(\.text))
    return NessieSection(
      familyText("shell.memberRules.allowed.title"),
      footer: ticked.isEmpty
        ? familyText("shell.memberRules.allowed.all")
        : familyCount("shell.memberRules.allowed.some", ticked.count)
    ) {
      VStack(alignment: .leading, spacing: NessieSpace.s12) {
        Text(familyText("shell.memberRules.allowed.description", ["name": child.name]))
          .nessieText(.footnote, .inkMuted)
        if helpers.isEmpty { Text(familyText("shell.memberRules.allowed.empty")).nessieText(.body, .inkMuted) }
      }
      .familyCardBlock()
      ForEach(helpers) { helper in
        NessieChoiceRow(helper.title, kind: .multiple, isSelected: ticked.contains(helper.value)) {
          var next = ticked
          if next.contains(helper.value) { next.remove(helper.value) } else { next.insert(helper.value) }
          write("allowed-agents", ["agentIds": helpers.map(\.value).filter(next.contains)]) {
            allowed = (allowed ?? .null).merging($0)
          }
        }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.child.allowed")
  }

  private var refusal: String? {
    let code = hours?["refusal"].text ?? ""
    return code.isEmpty ? nil : familyText("shell.memberRules.refusal." + code, ["name": child.name])
  }

  @ViewBuilder private var hoursSection: some View {
    let kept = hours?["hours"] ?? .null
    NessieSection(familyText("shell.memberRules.hours.title")) {
      NessieSwitchRow(
        familyText("shell.memberRules.hours.switch"),
        detail: familyText("shell.memberRules.hours.description", ["name": child.name]), icon: .clock,
        isOn: Binding(get: { !kept.isNull }, set: { keep($0 ? FamilyHours.usual() : nil) }),
        isBusy: hours == nil && !failed, lockedReason: refusal)
      if !kept.isNull, refusal == nil { window(kept) }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.child.hours")
  }

  @ViewBuilder private func window(_ kept: ChatValue) -> some View {
    let days = kept["days"].items.map(\.text)
    let start = pending["start"] ?? kept["start"].text
    let end = pending["end"] ?? kept["end"].text
    NessieFormField(familyText("shell.memberRules.hours.days")) {
      NessieChipStrip(hasMargin: false) {
        ForEach(FamilyHours.days, id: \.self) { day in
          NessieChip(FamilyHours.name(day), isSelected: days.contains(day)) {
            let next = FamilyHours.days.filter { $0 == day ? !days.contains(day) : days.contains($0) }
            // A window needs a day: the last one stays.
            if !next.isEmpty { change(kept, ["days": next]) }
          }
        }
      }
    }
    .familyCardBlock()
    NessieDateField(
      familyText("shell.memberRules.hours.from"),
      selection: Binding(get: { FamilyHours.date(start) ?? Date() }, set: { setTime("start", $0, kept) }),
      mode: .time)
      .nessiePageMargin()
    NessieDateField(
      familyText("shell.memberRules.hours.to"),
      selection: Binding(get: { FamilyHours.date(end) ?? Date() }, set: { setTime("end", $0, kept) }),
      mode: .time)
      .nessiePageMargin()
    if end < start {
      Text(familyText("shell.memberRules.hours.overnight")).nessieText(.footnote, .inkMuted).familyCardBlock()
    }
    NessieFormField(familyText("shell.memberRules.hours.timeZone")) {
      NessieSelect(
        kept["timeZone"].text,
        selection: Binding(get: { kept["timeZone"].text }, set: { change(kept, ["timeZone": $0]) }),
        options: zones(kept["timeZone"].text).map { NessieOption($0, $0.replacingOccurrences(of: "_", with: " ")) })
    }
    .familyCardBlock()
  }

  private func zones(_ current: String) -> [String] {
    let all = TimeZone.knownTimeZoneIdentifiers
    return all.contains(current) ? all : [current] + all
  }

  /// Equal times are no window at all: what was picked stays on screen, unsaved, until the other
  /// time is changed too.
  private func setTime(_ field: String, _ date: Date, _ kept: ChatValue) {
    let clock = FamilyHours.clock(date)
    var times = ["start": pending["start"] ?? kept["start"].text, "end": pending["end"] ?? kept["end"].text]
    guard times[field] != clock else { return }
    times[field] = clock
    if times["start"] == times["end"] {
      pending[field] = clock
    } else {
      pending = [:]
      change(kept, times)
    }
  }

  private func change(_ kept: ChatValue, _ fields: [String: Any]) {
    guard var next = kept.plain as? [String: Any] else { return }
    for (name, value) in fields { next[name] = value }
    keep(next)
  }

  private func keep(_ next: [String: Any]?) {
    pending = [:]
    write("agent-hours", ["hours": next.map { $0 as Any } ?? NSNull()]) { hours = (hours ?? .null).merging($0) }
  }

  private func write(_ rest: String, _ body: [String: Any], _ took: @escaping (ChatValue) -> Void) {
    Task { @MainActor in
      save = .saving
      let saved = try? await api.get(child.path(rest), "PUT", body)
      guard api.isActive else { return }
      if let saved { took(saved) }
      save = saved == nil ? .failed : .saved
    }
  }

  @MainActor private func load() async {
    async let ticks = try? api.get(child.path("allowed-agents"))
    async let choices = FamilyRuleHelpers.load(api, withAssistant: false)
    let kept = try? await api.get(child.path("agent-hours"))
    let (may, offered) = await (ticks, choices)
    guard !Task.isCancelled, api.isActive else { return }
    hours = kept
    allowed = may
    helpers = offered
    failed = kept == nil
  }
}
