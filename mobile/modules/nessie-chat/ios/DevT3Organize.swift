import NessieUI
import SwiftUI

/// Every computer's last T3 list, which is also where the groups a session may join come from.
let devT3ListsPath = "/api/v1/executors/dev/machines/t3-sessions"

/// The groups the reader's sessions already carry, each once, in name order.
func devKnownGroups(_ lists: [ChatValue]) -> [ChatValue] {
  var known: [String: ChatValue] = [:]
  let rows = lists.filter { $0["enabled"].yes && !$0["serviceOnly"].yes }.flatMap { $0["snapshot"]["rows"].items }
  for row in rows.sorted(by: { $0["updatedAt"].text > $1["updatedAt"].text }) {
    let group = row["group"]
    if !group.id.isEmpty, known[group.id] == nil { known[group.id] = group }
  }
  return known.values.sorted {
    let order = $0["name"].text.compare($1["name"].text, options: [], range: nil, locale: chatLocale())
    return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
  }
}

/// The session a change is about: where the change is sent, what it is called, and how it stands.
struct DevOrganizeSubject {
  let path: String
  let title: String
  let computer: String
  let state: ChatValue
  let working: Bool

  static func thread(machine: String, row: ChatValue, computer: String, title: String) -> DevOrganizeSubject {
    DevOrganizeSubject(
      path: "/api/v1/executors/" + ClientsLink.segment(machine) + "/t3-sessions/" + ClientsLink.segment(row.id),
      title: title, computer: computer, state: row,
      working: row["running"].yes || row["section"].text == "working")
  }

  /// A ticket's session, which the server moves by its own id.
  static func session(_ session: ChatValue) -> DevOrganizeSubject {
    DevOrganizeSubject(
      path: "/api/v1/executors/dev/sessions/" + ClientsLink.segment(session.id),
      title: session["title"].text, computer: session["machine"]["label"].text, state: session["organize"],
      working: ["working", "starting", "waiting"].contains(session["state"].text))
  }

  var archived: Bool { state["archived"].yes || !state["archivedAt"].text.isEmpty }
  var settled: Bool { state["settled"].yes || !state["settledAt"].text.isEmpty }
  var snoozed: Bool { (DevTime.date(state["snoozedUntil"].text) ?? .distantPast) > Date() }
}

/// Why a change was not made, in the reader's words, and the ticket that holds the session.
struct DevOrganizeRefusal: Equatable {
  let title: String
  let body: String
  var ticketID = ""
}

private let devOrganizeErrors = [
  "groups_unsupported": "groupsUnsupported", "groups_disabled": "groupsDisabled",
  "organize_unsupported": "organizeUnsupported", "access_too_low": "accessTooLow", "busy": "busy",
  "offline": "offline", "denied": "denied", "gone": "gone", "refused": "other", "ticket_hold": "ticketHold",
  "approval": "approval", "archived": "alreadyArchived", "group_changed": "groupChanged", "not_sent": "notSent"
]

/// Sends one change; nil when it was made.
func devOrganize(_ api: ChatAPI, subject: DevOrganizeSubject, input: [String: Any]) async -> DevOrganizeRefusal? {
  var code = "unknown"
  var hold = ChatValue.null
  do {
    let result = try await api.get(subject.path + "/organize", "POST", input)
    if result["ok"].yes { return nil }
    code = result["code"].text
    hold = result["ticketHold"]
  } catch {
    if let status = (error as? ChatFailure)?.status, [400, 401, 403, 404, 422].contains(status) { code = "not_sent" }
  }
  let values = ["computer": subject.computer, "ticket": hold["key"].text, "title": subject.title]
  if code == "unknown" {
    return DevOrganizeRefusal(
      title: devText("t3Organize.unknown.title", values), body: devText("t3Organize.unknown.body"))
  }
  let body = code == "working" ? devText("t3Organize.blocked.working")
    : devText("t3Organize.error." + (devOrganizeErrors[code] ?? "other"), values)
  return DevOrganizeRefusal(
    title: devText("t3Organize.error.title", values), body: body, ticketID: hold["taskId"].text)
}

/// The one organize menu: what the web's menu offers, for a list row, a session page and a session log.
struct DevOrganizeMenu<Label: View>: View {
  let api: ChatAPI
  let subject: DevOrganizeSubject
  /// The groups on offer; nil reads them when the menu appears.
  var groups: [ChatValue]?
  /// A ticket's screen offers no pin and no snooze, as on the web.
  var ticketScope = false
  let navigate: (String) -> Void
  let moved: () -> Void
  @ViewBuilder let label: () -> Label
  @State private var read: [ChatValue] = []
  @State private var busy = false
  @State private var refusal: DevOrganizeRefusal?
  @State private var sheet: Sheet?
  @State private var name = ""
  @State private var moment = Date()

  private enum Sheet: String, Identifiable {
    case snooze, group
    var id: String { rawValue }
  }

  var body: some View {
    NessieMenu(sections: sections) { label() }
      .disabled(busy)
      .accessibilityLabel(devText("t3Organize.menu", ["title": subject.title]))
      .task(id: ClientsGrant(api)) {
        guard groups == nil, subject.state["supportsGroups"].yes else { return }
        if let lists = try? await DevSnapshots.shared.fetch(api, devT3ListsPath), !Task.isCancelled {
          read = devKnownGroups(lists.items)
        }
      }
      .sheet(item: $sheet) { form($0) }
      .alert(refusal?.title ?? "", isPresented: Binding(
        get: { refusal != nil && sheet == nil }, set: { if !$0 { refusal = nil } }
      ), presenting: refusal) { value in
        if !value.ticketID.isEmpty {
          Button(devText("t3Organize.error.openTicket")) { navigate(DevRoute.ticket(value.ticketID)) }
        }
        Button(L("OK"), role: .cancel) {}
      } message: { Text($0.body) }
  }

  private func submit(_ input: [String: Any]) {
    guard !busy, api.isActive else { return }
    busy = true
    refusal = nil
    Task { @MainActor in
      defer { busy = false }
      let answer = await devOrganize(api, subject: subject, input: input)
      guard api.isActive else { return }
      refusal = answer
      if answer == nil {
        sheet = nil
        name = ""
      }
      moved()
    }
  }

  private func item(
    _ key: String, _ action: String, title: String? = nil, extra: [String: Any] = [:], blocked: String? = nil
  ) -> NessieMenuItem {
    let words = title ?? devText("t3Organize." + key)
    var input = extra
    input["action"] = action
    return NessieMenuItem(id: key, blocked.map { words + " · " + $0 } ?? words, disabled: blocked != nil) {
      submit(input)
    }
  }

  private var sections: [[NessieMenuItem]] {
    if subject.archived { return [[item("restore", "unarchive")]] }
    let state = subject.state
    let hold = state["ticketHold"]["key"].text
    let blocked = !hold.isEmpty ? devText("t3Organize.blocked.ticket", ["ticket": hold])
      : subject.working ? devText("t3Organize.blocked.working") : nil
    var result: [[NessieMenuItem]] = []
    if !ticketScope && !subject.settled {
      let first = subject.snoozed ? item("wake", "unsnooze")
        : item(state["pinned"].yes ? "unpin" : "pin", state["pinned"].yes ? "unpin" : "pin")
      result.append([first])
      result.append(snoozeItems)
    }
    result.append([subject.settled ? item("unsettle", "unsettle")
                    : item("settle", "settle", blocked: blocked)])
    result.append(groupItems)
    if state["supportsArchive"].yes { result.append([item("archive", "archive", blocked: blocked)]) }
    return result
  }

  private var snoozeItems: [NessieMenuItem] {
    let now = Date()
    let calendar = Calendar.current
    func morning(_ days: Int) -> Date {
      let day = calendar.date(byAdding: .day, value: days, to: now) ?? now
      return calendar.date(bySettingHour: 9, minute: 0, second: 0, of: day) ?? day
    }
    // Sunday is 1: the next Monday is tomorrow, so "tomorrow" is left out.
    let weekday = calendar.component(.weekday, from: now) - 1
    let monday = morning((8 - weekday) % 7 == 0 ? 7 : (8 - weekday) % 7)
    let time = monday.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: chatLocale()))
    let prefix = devText(subject.snoozed ? "t3Organize.changeTime" : "t3Organize.snooze") + " · "
    func snooze(_ key: String, _ until: Date, _ words: String) -> NessieMenuItem {
      item(key, "snooze", title: prefix + words, extra: ["snoozedUntil": DevTime.stamp(until)])
    }
    var items = [snooze("snoozeIn3Hours", now.addingTimeInterval(10_800), devText("t3Organize.snoozeIn3Hours"))]
    if weekday != 0 {
      items.append(snooze("snoozeTomorrow", morning(1), devText("t3Organize.snoozeTomorrow", ["time": time])))
    }
    items.append(snooze("snoozeMonday", monday, devText("t3Organize.snoozeMonday", ["time": time])))
    items.append(NessieMenuItem(id: "pick", prefix + devText("t3Organize.snoozePick")) {
      let current = DevTime.date(subject.state["snoozedUntil"].text)
      moment = subject.snoozed ? current ?? Date() : Date().addingTimeInterval(10_800)
      refusal = nil
      sheet = .snooze
    })
    return items
  }

  private var groupItems: [NessieMenuItem] {
    let state = subject.state
    let heading = devText("t3Organize.group") + " · "
    guard state["supportsGroups"].yes else {
      let reason = state["groupsAvailability"].text == "disabled"
        ? devText("t3Organize.error.groupsDisabled", ["computer": subject.computer])
        : devText("t3Organize.blocked.version", ["computer": subject.computer])
      return [item("group", "ungroup", blocked: reason)]
    }
    let current = state["group"].id
    var items = (groups ?? read).map { group in
      NessieMenuItem(id: "group:" + group.id, heading + group["name"].text, selected: group.id == current) {
        submit(["action": "group", "group": group.devJSON])
      }
    }
    items.append(NessieMenuItem(
      id: "no-group", heading + devText("t3Organize.noGroup"), selected: state["group"] == .null
    ) { submit(["action": "ungroup"]) })
    items.append(NessieMenuItem(id: "new-group", heading + devText("t3Organize.newGroup")) {
      name = ""
      refusal = nil
      sheet = .group
    })
    return items
  }

  private func form(_ kind: Sheet) -> some View {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    return ScrollView {
      VStack(alignment: .leading, spacing: 12) {
        if kind == .snooze {
          Text(devText("t3Organize.snoozeDialog.title")).font(.headline)
          Text(devText("t3Organize.snoozeDialog.lead", ["title": subject.title]))
          NessieDateField(devText("t3Organize.snoozeDialog.when"), selection: $moment, mode: .dateTime)
          DevNote(text: devText("t3Organize.snoozeDialog.help", ["zone": TimeZone.current.identifier]))
          if moment <= Date() { DevNote(text: devText("t3Organize.snoozeDialog.past"), tone: .danger) }
        } else {
          Text(devText("t3Organize.groupDialog.title")).font(.headline)
          Text(devText("t3Organize.groupDialog.lead"))
          NessieTextField(devText("t3Organize.groupDialog.name"), text: $name)
        }
        if let refusal { NessieNotice(refusal.body, tone: .danger) }
        NessieButton(
          devText(kind == .snooze ? "t3Organize.snoozeDialog.confirm" : "t3Organize.groupDialog.confirm"),
          variant: .primary, fullWidth: true, isLoading: busy
        ) {
          if kind == .snooze {
            if moment > Date() { submit(["action": "snooze", "snoozedUntil": DevTime.stamp(moment)]) }
          } else if !trimmed.isEmpty && trimmed.count <= 80 {
            let fold = trimmed.precomposedStringWithCanonicalMapping.lowercased()
            let same = (groups ?? read).first {
              $0["name"].text.precomposedStringWithCanonicalMapping.lowercased() == fold
            }
            if let same {
              submit(["action": "group", "group": same.devJSON])
            } else { submit(["action": "create_group", "name": trimmed]) }
          }
        }
        NessieButton(devText("t3Organize.cancel"), variant: .plain, fullWidth: true) { sheet = nil }
      }
      .padding()
    }
    .presentationDetents([.medium, .large])
  }
}
