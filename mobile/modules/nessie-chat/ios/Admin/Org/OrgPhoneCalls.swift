import NessieUI
import SwiftUI

/// Telephone calls: the address they are read at and the words for a call.
enum OrgCalls {
  static let base = "/api/v1/comms/voice/telephone/"
  static let known = [
    "queued", "initiated", "ringing", "in-progress", "completed", "failed", "busy", "no-answer", "canceled",
  ]

  static func connected(_ seconds: Int) -> String {
    let rest = String(format: "%02d", seconds % 60)
    let minutes = seconds / 60
    guard minutes >= 60 else { return "\(minutes):" + rest }
    return "\(minutes / 60):" + String(format: "%02d", minutes % 60) + ":" + rest
  }

  static func isOver(_ call: ChatValue) -> Bool {
    !call["endedAt"].text.isEmpty
      || ["completed", "failed", "busy", "no-answer", "canceled"].contains(call["status"].text)
  }

  static func status(_ call: ChatValue) -> String {
    let reason = call["endedFor"].text
    if !reason.isEmpty { return adminText("sms.callEndedFor.\(reason)") }
    let status = call["status"].text
    return known.contains(status) ? adminText("sms.callStatus.\(status)") : status
  }
}

/// What the team's people spent on calls in a month.
struct OrgCallUsage: View {
  let session: AdminSession
  @State private var month: String
  @State private var names: [String: String] = [:]

  init(session: AdminSession) {
    self.session = session
    _month = State(initialValue: Self.key(Date()))
  }

  var body: some View {
    OrgSelect(label: adminText("sms.callUsageMonth"), value: month, options: months) { month = $0 }
    OrgLoaded(
      session: session, path: OrgCalls.base + "usage?month=" + month, failure: adminText("sms.callUsageFailed"),
      poll: { $0["people"].items.contains { $0["unsettledCalls"].count > 0 } ? 10 : nil }
    ) { answer, _ in
      let people = answer["people"].items
      if people.isEmpty {
        NessieEmptyState(adminText("sms.callUsageEmpty"), icon: .phone)
      } else {
        NessieSection(footer: adminText("sms.callUsageModelCharges")) {
          ForEach(people, id: \.self) { row($0) }
        }
        .task { await readNames() }
      }
    }
  }

  private func row(_ person: ChatValue) -> some View {
    let subject = person["subject"].text
    let unsettled = person["unsettledCalls"].count
    let name = names[subject] ?? adminText("sms.memberUnavailable") + " · " + String(subject.suffix(6))
    return NessieDataRow(
      subject.isEmpty ? adminText("sms.callUsageOutside") : name,
      subtitle: adminText(
        "sms.callUsageBilledMinutes", ["minutes": OrgFormat.number(Double(person["billedMinutes"].count))]),
      status: unsettled > 0 ? adminText("sms.callUsagePending", ["count": String(unsettled)]) : nil,
      cells: [
        NessieDataCell(adminText("sms.callUsageCount"), OrgFormat.number(Double(person["calls"].count))),
        NessieDataCell(
          adminText("sms.callUsageDuration"), OrgCalls.connected(person["connectedSeconds"].count)),
        NessieDataCell(adminText("sms.callUsageCredits"), person["phoneCredits"].text),
      ])
  }

  private static func key(_ date: Date) -> String {
    let parts = Calendar(identifier: .gregorian).dateComponents([.year, .month], from: date)
    return String(format: "%04d-%02d", parts.year ?? 0, parts.month ?? 0)
  }

  /// A year either side of the month on screen, so older bills stay reachable.
  private var months: [NessieOption<String>] {
    let calendar = Calendar(identifier: .gregorian)
    let parts = month.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 2,
      let middle = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: 1))
    else { return [] }
    let names = DateFormatter()
    names.locale = chatLocale()
    names.setLocalizedDateFormatFromTemplate("yMMMM")
    return (-12...12).reversed().compactMap { calendar.date(byAdding: .month, value: $0, to: middle) }
      .map { NessieOption(Self.key($0), names.string(from: $0)) }
  }

  @MainActor private func readNames() async {
    // Without the roster a row says that the person is unavailable.
    let people = (try? await OrgPhones.roster(session, status: "all")) ?? []
    names = Dictionary(people.map { ($0["uoaSub"].text, OrgPhones.name($0)) }, uniquingKeysWith: { first, _ in first })
  }
}

/// A number's calls: placing one, and ending, transferring or reading one that was made.
struct OrgNumberCalls: View {
  let session: AdminSession
  let number: ChatValue
  @StateObject private var action = OrgAction()
  @State private var destination = ""
  @State private var attempt = UUID().uuidString.lowercased()
  @State private var names: [String: String] = [:]
  @State private var opened: String?

  var body: some View {
    if !number["voiceAllowed"].yes { OrgNote(adminText("sms.callSelectResponder")) }
    OrgLoaded(
      session: session, path: OrgCalls.base + "calls", failure: adminText("sms.callsLoadFailed"),
      poll: { $0["calls"].items.contains { !OrgCalls.isOver($0) } ? 5 : nil }
    ) { answer, reload in
      if number["voiceAllowed"].yes, ["active", "setup"].contains(number["status"].text) { dial(reload) }
      history(answer["calls"].items.filter { ends($0).contains(number["number"].text) }, reload)
    }
  }

  private func ends(_ call: ChatValue) -> [String] { [call["fromNumber"].text, call["toNumber"].text] }

  @ViewBuilder private func dial(_ reload: @escaping () -> Void) -> some View {
    let to = destination.trimmingCharacters(in: .whitespaces)
    OrgField(
      label: adminText("sms.callDestination"), text: $destination, help: adminText("sms.domesticCallsOnly"),
      placeholder: "+44…", limit: 30
    )
    .keyboardType(.phonePad)
    OrgProblem(action: action)
    OrgButton(
      title: adminText("sms.placeCall"), primary: true, loading: action.busy, disabled: !OrgPhones.isNumber(to)
    ) {
      action.run(message: { session.errorMessage($0, fallback: adminText("sms.callStartFailed")) }) {
        try await session.post(
          OrgCalls.base + "calls", ["numberId": number.id, "to": to, "idempotencyKey": attempt])
        destination = ""
        attempt = UUID().uuidString.lowercased()
        reload()
      }
    }
  }

  private func history(_ calls: [ChatValue], _ reload: @escaping () -> Void) -> some View {
    let named = calls.contains { !$0["participantSubject"].text.isEmpty }
    let call = calls.first { $0.id == opened }
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if calls.isEmpty {
        NessieEmptyState(adminText("sms.noCalls"), icon: .phone)
      } else {
        OrgPaged(rows: calls) { shown in
          NessieSection(adminText("sms.callsTitle")) {
            ForEach(shown, id: \.id) { call in
              NessieListRow(
                other(call), subtitle: OrgFormat.moment(call["createdAt"].text) + " · " + participant(call),
                meta: OrgCalls.status(call), leading: .icon(.phone), accessory: .chevron
              ) { opened = call.id }
            }
          }
        }
      }
    }
    .task(id: named) { if named { await readNames() } }
    .nessieSheet(call.map(other) ?? "", isPresented: .orgPresent($opened), size: .large) {
      if let call { OrgCall(session: session, call: call, participant: participant(call), changed: reload) }
    }
  }

  private func other(_ call: ChatValue) -> String {
    call["direction"].text == "inbound" ? call["fromNumber"].text : call["toNumber"].text
  }

  private func participant(_ call: ChatValue) -> String {
    let subject = call["participantSubject"].text
    if subject.isEmpty { return adminText("sms.callUsageOutside") }
    return names[subject] ?? adminText("sms.memberUnavailable")
  }

  @MainActor private func readNames() async {
    let people = (try? await OrgPhones.roster(session, status: "all")) ?? []
    names = Dictionary(people.map { ($0["uoaSub"].text, OrgPhones.name($0)) }, uniquingKeysWith: { first, _ in first })
  }
}

/// One call: what it cost, what can still be done with it, and what the agent said.
private struct OrgCall: View {
  let session: AdminSession
  let call: ChatValue
  let participant: String
  let changed: () -> Void
  @StateObject private var action = OrgAction()
  @State private var target = ""
  @State private var attempt = UUID().uuidString.lowercased()

  private var path: String { OrgCalls.base + "calls/" + adminSegment(call.id) }
  private var transferred: String { call["transfer"]["to"].text }

  var body: some View {
    let live = call["endedAt"].text.isEmpty
    let status = call["status"].text
    NessieSection {
      NessieValueRow(adminText("sms.callState"), value: OrgCalls.status(call))
      NessieValueRow(adminText("sms.callTime"), value: OrgFormat.moment(call["createdAt"].text))
      NessieValueRow(adminText("sms.callParticipant"), value: participant)
      NessieValueRow(
        adminText("sms.callDuration"),
        value: call["durationSeconds"].orgNumber == nil ? "—" : OrgCalls.connected(call["durationSeconds"].count))
      NessieValueRow(
        adminText("sms.callCredits"),
        value: call["consumedCredits"].text.isEmpty ? "—" : call["consumedCredits"].text)
      if !transferred.isEmpty { NessieListRow(adminText("sms.callTransferredTo", ["number": transferred])) }
    }
    OrgProblem(action: action)
    if live, status == "in-progress", transferred.isEmpty { transfer }
    if live, ["initiated", "ringing", "in-progress"].contains(status) {
      OrgButton(
        title: adminText("sms.endCall"), destructive: true, loading: action.running == "end", disabled: action.busy
      ) {
        action.run("end", message: { session.errorMessage($0, fallback: adminText("sms.callEndFailed")) }) {
          try await session.post(path + "/end")
          changed()
        }
      }
    }
    if call["historyAvailable"].yes { said }
  }

  @ViewBuilder private var transfer: some View {
    let to = target.trimmingCharacters(in: .whitespaces)
    OrgField(
      label: adminText("sms.callTransferDestination"), text: $target, placeholder: "+44…", limit: 30
    )
    .keyboardType(.phonePad)
    OrgButton(
      title: adminText("sms.transferCall"), loading: action.running == "transfer",
      disabled: action.busy || !OrgPhones.isNumber(to)
    ) {
      action.run("transfer", message: { session.errorMessage($0, fallback: adminText("sms.callTransferFailed")) }) {
        try await session.post(path + "/transfer", ["to": to, "idempotencyKey": attempt])
        target = ""
        attempt = UUID().uuidString.lowercased()
        changed()
      }
    }
  }

  private var said: some View {
    OrgLoaded(session: session, path: path + "/history", failure: adminText("sms.callHistoryFailed")) { answer, _ in
      let entries = answer["entries"].items
      NessieSection(adminText("sms.callHistory"), footer: adminText("sms.callHistoryScope")) {
        if entries.isEmpty { NessieListRow(adminText("sms.callHistoryEmpty"), titleLines: 3) }
        ForEach(entries, id: \.id) { entry in
          NessieListRow(entry["text"].text, subtitle: OrgFormat.moment(entry["receivedAt"].text), titleLines: 40)
        }
      }
      if answer["truncated"].yes { OrgNote(adminText("sms.callHistoryTruncated"), tone: .warning) }
    }
  }
}
