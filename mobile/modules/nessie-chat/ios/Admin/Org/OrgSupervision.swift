import NessieUI
import SwiftUI

/// What a team's admins set for one member: supervision, guidance for agents, hours, and the agents they may use.
struct OrgSupervision: View {
  let session: AdminSession
  /// Empty for somebody who has never signed in.
  let userID: String
  let name: String
  /// Closes what this stands on before the reader opens.
  let leave: () -> Void
  @State private var supervised = false

  private var copy: OrgCopy { OrgCopy(session) }
  private var path: String { "/api/v1/identity/people/" + orgQuery(userID) }

  var body: some View {
    if userID.isEmpty {
      let refusal = copy.supervision("refusal.not_signed_in", ["name": name])
      NessieSection {
        NessieSwitchRow(copy.supervision("switch"), isOn: .constant(false), lockedReason: refusal)
      }
    } else {
      OrgLoaded(session: session, path: path + "/supervision", failure: copy.supervision("loadFailed")) { answer, _ in
        OrgSupervisionMark(
          session: session, path: path + "/supervision", name: name, held: answer["data"], supervised: $supervised,
          read: {
            leave()
            session.open("/admin/people/\(orgQuery(userID))/conversations")
          })
      }
      OrgGuidance(session: session, name: name, path: path + "/guidance", shared: false)
      if supervised {
        OrgGuidance(session: session, name: name, path: "/api/v1/identity/supervision/guidance", shared: true)
      }
      OrgLoaded(session: session, path: path + "/agent-hours", failure: copy.rules("hours.loadFailed")) { answer, _ in
        OrgHoursPanel(session: session, path: path + "/agent-hours", name: name, held: answer["data"])
      }
      if supervised { OrgAllowedAgents(session: session, path: path + "/allowed-agents", name: name) }
    }
  }
}

private struct OrgSupervisionMark: View {
  let session: AdminSession
  let path: String
  let name: String
  let refusal: String
  @Binding var supervised: Bool
  let read: () -> Void
  @StateObject private var action = OrgAction()
  @State private var isOn: Bool
  @State private var ageBand: String

  init(
    session: AdminSession, path: String, name: String, held: ChatValue, supervised: Binding<Bool>,
    read: @escaping () -> Void
  ) {
    self.session = session
    self.path = path
    self.name = name
    self.read = read
    refusal = held["refusal"].text
    _supervised = supervised
    _isOn = State(initialValue: held["supervised"].yes)
    _ageBand = State(initialValue: held["ageBand"].text)
  }

  var body: some View {
    let copy = OrgCopy(session)
    NessieSection(footer: isOn && refusal.isEmpty ? copy.supervision("ageBandHint") : nil) {
      NessieSwitchRow(
        copy.supervision("switch"), detail: copy.supervision("description", ["name": name]),
        isOn: Binding(get: { isOn }, set: { save($0, $0 ? ageBand : "") }),
        lockedReason: refusal.isEmpty ? nil : copy.supervision("refusal." + refusal, ["name": name]))
      if isOn, refusal.isEmpty {
        NessieListRow(copy.supervision("read"), leading: .icon(.message), accessory: .chevron, action: read)
      }
    }
    .onAppear { supervised = isOn && refusal.isEmpty }
    if isOn, refusal.isEmpty {
      OrgSelect(label: copy.supervision("ageBand"), value: ageBand, options: OrgAges.options) { save(true, $0) }
    }
    OrgSaved(action: action)
  }

  private func save(_ next: Bool, _ band: String) {
    let held = (isOn, ageBand)
    let failure = OrgCopy(session).supervision("saveFailed")
    show(next, band)
    action.run(
      queues: true,
      message: {
        show(held.0, held.1)
        return session.errorMessage($0, fallback: failure)
      }
    ) {
      show(next, band)
      let age: Any = band.isEmpty ? NSNull() : band
      try await session.put(path, ["supervised": next, "ageBand": age])
    }
  }

  private func show(_ next: Bool, _ band: String) {
    isOn = next
    ageBand = band
    supervised = next
  }
}

/// The days and times a member's agents answer. Each change saves as it is made.
private struct OrgHoursPanel: View {
  struct Hours: Equatable {
    var days = OrgHoursPanel.week
    var start = "07:00"
    var end = "20:00"
    var zone = TimeZone.current.identifier
  }

  static let week = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]

  let session: AdminSession
  let path: String
  let name: String
  let refusal: String
  @StateObject private var action = OrgAction()
  @State private var hours: Hours?

  init(session: AdminSession, path: String, name: String, held: ChatValue) {
    self.session = session
    self.path = path
    self.name = name
    refusal = held["refusal"].text
    let own = held["hours"]
    _hours = State(
      initialValue: own == .null
        ? nil
        : Hours(
          days: own["days"].items.map(\.text), start: own["start"].text, end: own["end"].text,
          zone: own["timeZone"].text))
  }

  var body: some View {
    let copy = OrgCopy(session)
    NessieSection {
      NessieSwitchRow(
        copy.rules("hours.switch"), detail: copy.rules("hours.description", ["name": name]),
        isOn: Binding(get: { hours != nil }, set: { save($0 ? Hours() : nil) }),
        lockedReason: refusal.isEmpty ? nil : copy.rules("refusal." + refusal, ["name": name]))
    }
    if let hours, refusal.isEmpty {
      NessieSection(copy.rules("hours.days")) {
        ForEach(Self.week, id: \.self) { day in
          let isOn = hours.days.contains(day)
          NessieChoiceRow(dayName(day), kind: .multiple, isSelected: isOn) { toggle(day, hours) }
            .disabled(isOn && hours.days.count == 1)
        }
      }
      NessieSection(footer: hours.end < hours.start ? copy.rules("hours.overnight") : nil) {
        NessieDateField(copy.rules("hours.from"), selection: clock(hours, \.start), mode: .time)
        NessieDateField(copy.rules("hours.to"), selection: clock(hours, \.end), mode: .time)
        OrgPickRow(
          label: copy.rules("hours.timeZone"), value: hours.zone,
          options: OrgFormat.timeZones(hours.zone).map { NessieOption($0, OrgFormat.timeZone($0)) }
        ) { zone in
          var next = hours
          next.zone = zone
          save(next)
        }
      }
    }
    OrgSaved(action: action)
  }

  private func dayName(_ day: String) -> String {
    var calendar = Calendar(identifier: .gregorian)
    calendar.locale = chatLocale()
    // The calendar's week starts on Sunday.
    let index = ((Self.week.firstIndex(of: day) ?? 0) + 1) % 7
    return calendar.standaloneWeekdaySymbols[index].localizedCapitalized
  }

  private func toggle(_ day: String, _ hours: Hours) {
    var next = hours
    next.days = Self.week.filter { $0 == day ? !hours.days.contains(day) : hours.days.contains($0) }
    if !next.days.isEmpty { save(next) }
  }

  private func clock(_ hours: Hours, _ field: WritableKeyPath<Hours, String>) -> Binding<Date> {
    Binding(
      get: {
        let parts = hours[keyPath: field].split(separator: ":").compactMap { Int($0) }
        return Calendar.current.date(
          bySettingHour: parts.first ?? 0, minute: parts.last ?? 0, second: 0, of: Date()) ?? Date()
      },
      set: {
        let time = Calendar.current.dateComponents([.hour, .minute], from: $0)
        var next = hours
        next[keyPath: field] = String(format: "%02d:%02d", time.hour ?? 0, time.minute ?? 0)
        guard next != hours else { return }
        // Equal times are no window at all, so they wait on screen until the other one changes too.
        if next.start == next.end { self.hours = next } else { save(next) }
      })
  }

  private func wire(_ hours: Hours) -> Any {
    ["days": hours.days, "start": hours.start, "end": hours.end, "timeZone": hours.zone] as [String: Any]
  }

  private func save(_ next: Hours?) {
    let held = hours
    let failure = OrgCopy(session).rules("hours.saveFailed")
    hours = next
    let sent = next.map(wire) ?? NSNull()
    action.run(
      queues: true,
      message: {
        hours = held
        return session.errorMessage($0, fallback: failure)
      }
    ) {
      hours = next
      try await session.put(path, ["hours": sent])
    }
  }
}

/// The agents an admin can name for a member: every one they could talk to, not a spawned helper.
struct OrgAgentChoices {
  static let path = "/api/v1/agents?scope=all"

  static func read(_ answer: ChatValue, family: Bool, assistant: Bool) -> [NessieOption<String>] {
    answer["data"].items.filter { agent in
      let own = agent["agentKind"].text == "personal_assistant"
      return agent["parentAgentId"].text.isEmpty && (!family || own || !agent["systemManaged"].yes)
        && (assistant || !own)
    }
    .map { NessieOption($0.id, $0["name"].text) }
    .sorted { $0.title.localizedCompare($1.title) == .orderedAscending }
  }
}

/// The agents a supervised member may talk to. None ticked is every agent.
private struct OrgAllowedAgents: View {
  let session: AdminSession
  let path: String
  let name: String

  var body: some View {
    let copy = OrgCopy(session)
    OrgLoaded(session: session, path: path) { answer, _ in
      if answer["data"]["supervised"].yes, answer["data"]["refusal"].text.isEmpty {
        OrgLoaded(session: session, path: OrgAgentChoices.path) { agents, _ in
          OrgAllowedList(
            session: session, path: path, name: name,
            agents: OrgAgentChoices.read(agents, family: copy.family, assistant: false),
            held: answer["data"]["agentIds"].items.map(\.text))
        }
      }
    }
  }
}

private struct OrgAllowedList: View {
  let session: AdminSession
  let path: String
  let name: String
  let agents: [NessieOption<String>]
  @StateObject private var action = OrgAction()
  @State private var chosen: [String]

  init(session: AdminSession, path: String, name: String, agents: [NessieOption<String>], held: [String]) {
    self.session = session
    self.path = path
    self.name = name
    self.agents = agents
    _chosen = State(initialValue: held)
  }

  var body: some View {
    let copy = OrgCopy(session)
    let count = chosen.isEmpty ? copy.rules("allowed.all") : copy.allowed(chosen.count)
    if agents.isEmpty {
      OrgNote(copy.rules("allowed.empty"))
    } else {
      NessieSection(
        copy.rules("allowed.title"), footer: copy.rules("allowed.description", ["name": name]) + " " + count
      ) {
        ForEach(agents) { agent in
          let isOn = chosen.contains(agent.value)
          NessieChoiceRow(agent.title, kind: .multiple, isSelected: isOn) {
            save(isOn ? chosen.filter { $0 != agent.value } : chosen + [agent.value])
          }
        }
      }
    }
    OrgSaved(action: action)
  }

  private func save(_ next: [String]) {
    let held = chosen
    let failure = OrgCopy(session).rules("allowed.saveFailed")
    chosen = next
    action.run(
      queues: true,
      message: {
        chosen = held
        return session.errorMessage($0, fallback: failure)
      }
    ) {
      chosen = next
      try await session.put(path, ["agentIds": next])
    }
  }
}
