import NessieUI
import SwiftUI

private func familyRuleText(_ key: String, _ values: [String: String] = [:]) -> String {
  familyHomeText("shell.memberRules." + key, values)
}

private let familyHourDays = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

/// The helpers and hours tab: which helpers a child may use, and when they answer.
struct FamilyChildHelpers: View {
  let api: ChatAPI
  let child: FamilyMember

  var body: some View {
    VStack(spacing: NessieSpace.s16) {
      FamilyAllowedHelpers(api: api, child: child)
      FamilyHelperHours(api: api, child: child)
    }
  }
}

private struct FamilyAllowedHelpers: View {
  let api: ChatAPI
  let child: FamilyMember

  private struct Loaded {
    var chosen: [String]
    let shown: Bool
    let choices: [ChatValue]
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var saving = false
  @State private var problem: String?
  @State private var revision = 0

  private var path: String { FamilyParentsAPI.person(child.userID) + "/allowed-agents" }

  var body: some View {
    NessieLoadState(phase, retry: { revision += 1 }, content: { value in
      if value.shown {
        NessieNotice(
          familyRuleText("allowed.description", ["name": child.name]), title: familyRuleText("allowed.title")
        )
        .nessiePageMargin()
        if let problem { FamilyRefusalLine(text: problem) }
        NessieSection(footer: summary(value.chosen)) {
          if value.choices.isEmpty { NessieListRow(familyRuleText("allowed.empty")) }
          ForEach(value.choices, id: \.id) { agent in
            NessieChoiceRow(
              agent["name"].text, kind: .multiple, isSelected: value.chosen.contains(agent.id)
            ) { toggle(agent.id, value) }
          }
        }
      }
    })
    .task(id: revision) { await load() }
  }

  private func summary(_ chosen: [String]) -> String {
    chosen.isEmpty
      ? familyRuleText("allowed.all")
      : familyHomeCount("shell.memberRules.allowed.some", chosen.count)
  }

  @MainActor private func load() async {
    do {
      let read = try await api.get(path, forceNetwork: true)
      // The child's own assistant is always theirs, so it is never listed.
      // The list stands on its own: a refused helper list leaves nothing to tick.
      let choices = ((try? await familyRuleAgents(api)) ?? [])
        .filter { $0["agentKind"].text != "personal_assistant" }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(
        chosen: read["agentIds"].items.map(\.text),
        shown: read["supervised"].yes && read["refusal"].text.isEmpty, choices: choices))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed(familyHouseText("parents.error"))
    }
  }

  /// Each tick saves as it is made; a refused one is put back.
  private func toggle(_ agentID: String, _ value: Loaded) {
    guard !saving else { return }
    var next = value
    if next.chosen.contains(agentID) {
      next.chosen.removeAll { $0 == agentID }
    } else {
      next.chosen.append(agentID)
    }
    phase = .loaded(next)
    saving = true
    problem = nil
    Task { @MainActor in
      defer { saving = false }
      do {
        try await api.get(path, "PUT", ["agentIds": next.chosen])
      } catch {
        guard api.isActive else { return }
        phase = .loaded(value)
        problem = familyRefusalText(error, familyRuleText("allowed.saveFailed"))
      }
    }
  }
}

private struct FamilyHours: Equatable {
  var days: [String]
  var start: String
  var end: String
  var zone: String

  init(_ value: ChatValue) {
    days = value["days"].items.map(\.text)
    start = value["start"].text
    end = value["end"].text
    zone = value["timeZone"].text
  }

  /// Every day 07:00 to 20:00 where the parent is, the web's starting set.
  init() {
    days = familyHourDays
    start = "07:00"
    end = "20:00"
    zone = TimeZone.current.identifier
  }

  var body: [String: Any] { ["days": days, "start": start, "end": end, "timeZone": zone] }
}

private struct FamilyHelperHours: View {
  let api: ChatAPI
  let child: FamilyMember

  private struct Loaded {
    var hours: FamilyHours?
    let refusal: String
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var saving = false
  @State private var problem: String?
  @State private var picking = false
  @State private var revision = 0

  private var path: String { FamilyParentsAPI.person(child.userID) + "/agent-hours" }

  var body: some View {
    NessieLoadState(phase, retry: { revision += 1 }, content: { value in
      if let problem { FamilyRefusalLine(text: problem) }
      NessieSection(familyRuleText("hours.title")) {
        NessieSwitchRow(
          familyRuleText("hours.switch"), detail: familyRuleText("hours.description", ["name": child.name]),
          isOn: Binding(
            get: { value.hours != nil },
            set: { isOn in save(isOn ? FamilyHours() : nil, from: value) }))
        .disabled(saving || !value.refusal.isEmpty)
      }
      if !value.refusal.isEmpty {
        NessieNotice(familyRuleText("refusal." + value.refusal, ["name": child.name])).nessiePageMargin()
      } else if let hours = value.hours {
        schedule(hours, value)
      }
    })
    .task(id: revision) { await load() }
  }

  @ViewBuilder private func schedule(_ hours: FamilyHours, _ value: Loaded) -> some View {
    NessieSection(familyRuleText("hours.days")) {
      ForEach(Array(familyHourDays.enumerated()), id: \.element) { index, day in
        NessieChoiceRow(dayName(index), kind: .multiple, isSelected: hours.days.contains(day)) {
          var next = hours
          next.days = familyHourDays.filter { ($0 == day) != hours.days.contains($0) }
          // At least one day stays chosen.
          if !next.days.isEmpty { save(next, from: value) }
        }
      }
    }
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(familyRuleText("hours.from")) {
        NessieDateField(familyRuleText("hours.from"), selection: time(\.start, value), mode: .time)
      }
      NessieFormField(
        familyRuleText("hours.to"), help: hours.end < hours.start ? familyRuleText("hours.overnight") : nil
      ) {
        NessieDateField(familyRuleText("hours.to"), selection: time(\.end, value), mode: .time)
      }
      NessieValueRow(familyRuleText("hours.timeZone"), value: zoneName(hours.zone))
      NessieButton(familyRuleText("hours.timeZone"), variant: .secondary, size: .compact) { picking = true }
    }
    .nessiePageMargin()
    .nessieSelectSheet(
      familyRuleText("hours.timeZone"), isPresented: $picking,
      options: TimeZone.knownTimeZoneIdentifiers.map { NessieOption($0, zoneName($0)) },
      selection: Binding(
        get: { Optional(hours.zone) },
        set: { zone in
          guard let zone, zone != hours.zone else { return }
          var next = hours
          next.zone = zone
          save(next, from: value)
        }),
      emptyTitle: familyRuleText("hours.timeZone"))
  }

  private func zoneName(_ zone: String) -> String { zone.replacingOccurrences(of: "_", with: " ") }

  private func dayName(_ index: Int) -> String {
    let names = FamilyDay.calendar.standaloneWeekdaySymbols
    // The symbols start on Sunday; the family's week starts on Monday.
    return names.indices.contains((index + 1) % 7) ? names[(index + 1) % 7] : familyHourDays[index]
  }

  /// A wall-clock time as the picker holds it, and back. Equal times are no window, so they wait.
  private func time(
    _ field: WritableKeyPath<FamilyHours, String>, _ value: Loaded
  ) -> Binding<Date> {
    Binding(
      get: {
        let parts = (value.hours?[keyPath: field] ?? "").split(separator: ":").compactMap { Int($0) }
        let day = FamilyDay.startOfDay(Date())
        guard parts.count == 2 else { return day }
        return FamilyDay.calendar.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: day) ?? day
      },
      set: { date in
        guard var next = value.hours else { return }
        let parts = FamilyDay.calendar.dateComponents([.hour, .minute], from: date)
        let text = String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
        guard next[keyPath: field] != text else { return }
        next[keyPath: field] = text
        if next.start == next.end {
          phase = .loaded(Loaded(hours: next, refusal: value.refusal))
        } else {
          save(next, from: value)
        }
      })
  }

  @MainActor private func load() async {
    do {
      let read = try await api.get(path, forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      let hours = read["hours"] == .null ? nil : FamilyHours(read["hours"])
      phase = .loaded(Loaded(hours: hours, refusal: read["refusal"].text))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed(familyRuleText("hours.loadFailed"))
    }
  }

  private func save(_ hours: FamilyHours?, from: Loaded) {
    guard !saving else { return }
    phase = .loaded(Loaded(hours: hours, refusal: from.refusal))
    saving = true
    problem = nil
    Task { @MainActor in
      defer { saving = false }
      do {
        try await api.get(path, "PUT", ["hours": hours.map { $0.body as Any } ?? NSNull()])
      } catch {
        guard api.isActive else { return }
        phase = .loaded(from)
        problem = familyRefusalText(error, familyRuleText("hours.saveFailed"))
      }
    }
  }
}
