import NessieUI
import SwiftUI

/// One phone number, as the organisation or (`teamID`) as the team that has it.
struct OrgPhoneNumber: View {
  let session: AdminSession
  let numberID: String
  var teamID: String?

  var body: some View {
    OrgScreen(session: session, title: adminText("sms.number")) {
      if let teamID {
        if session.viewer.teamID == teamID {
          OrgPhonesConfigured(session: session, team: true) {
            OrgPhoneDirectory(session: session, teamID: teamID) { desk in
              if let number = desk.number(numberID), number["teamId"].text == teamID {
                team(number, desk)
              } else {
                missing
              }
            }
          }
        } else {
          NessieEmptyState(adminText("sms.selectTeamFirst"), icon: .team)
        }
      } else {
        OrgPhoneAdmin(session: session) { desk in
          if let number = desk.number(numberID) { organisation(number, desk) } else { missing }
        }
      }
    }
  }

  private var missing: some View { NessieEmptyState(adminText("sms.notFound"), icon: .phone) }

  @ViewBuilder private func team(_ number: ChatValue, _ desk: OrgPhoneDesk) -> some View {
    OrgPhoneFacts(number: number)
    if number["smsCapable"].yes, number["status"].text == "setup" {
      OrgNote(adminText("sms.teamSetupNeeded"), tone: .warning)
    }
    if !number["smsCapable"].yes {
      OrgNote(adminText("sms.help.callsOnly"))
    } else if !number["personalOwnerSubject"].text.isEmpty {
      OrgNote(adminText("sms.help.personal"))
    }
    OrgNumberRouting(desk: desk, number: number)
    if number["canManage"].yes {
      OrgNumberCalls(session: session, number: number)
      if number["smsCapable"].yes { OrgNumberPrepaid(desk: desk, number: number) }
    }
  }

  @ViewBuilder private func organisation(_ number: ChatValue, _ desk: OrgPhoneDesk) -> some View {
    OrgPhoneFacts(number: number)
    if number["status"].text == "released" {
      OrgNote(adminText("sms.releasedExplanation"))
      if !number["operation"].id.isEmpty {
        OrgPhoneOperation(desk: desk, operation: number["operation"], number: number)
      }
    } else {
      OrgNumberSetup(desk: desk, number: number)
      OrgNumberSettings(desk: desk, number: number)
      let teamID = number["teamId"].text
      if !teamID.isEmpty, teamID == session.viewer.teamID {
        OrgPhoneDirectory(session: session, teamID: teamID) { local in
          if let row = local.number(numberID) {
            OrgNumberRouting(desk: local, number: row, changed: { await desk.read() })
              .onChange(of: number) { Task { await local.read() } }
          }
        }
      }
    }
  }
}

private struct OrgPhoneFacts: View {
  let number: ChatValue

  var body: some View {
    let raw = number["number"].text
    let facts = [
      number["name"].text == raw ? "" : raw, number["description"].text, OrgPhones.country(number["country"].text),
      OrgPhones.owner(number),
    ]
    NessieSection {
      NessieListRow(
        number["name"].text, subtitle: facts.filter { !$0.isEmpty }.joined(separator: "\n"),
        meta: OrgPhones.status(number["status"].text), leading: .icon(.phone, tone: .accent), isEmphasized: true,
        subtitleLines: 12)
      NessieValueRow(adminText("sms.legalBusiness"), value: number["businessName"].text)
      if !number["teamName"].text.isEmpty { NessieValueRow(adminText("sms.team"), value: number["teamName"].text) }
    }
  }
}

/// Finishes a number's setup by itself: it goes to the selected team, then its messages are connected.
private struct OrgNumberSetup: View {
  let desk: OrgPhoneDesk
  let number: ChatValue
  @StateObject private var action = OrgAction()
  @State private var started: String?

  private var teamID: String {
    let selected = desk.session.viewer.teamID
    return desk.directory?["teams"].items.contains { $0.id == selected } == true ? selected : ""
  }

  private var needed: Bool {
    let held = number["teamId"].text
    return number["canManage"].yes && !teamID.isEmpty && (held.isEmpty || held == teamID)
      && ["setup", "active", "paused"].contains(number["status"].text)
      && (held.isEmpty || (number["smsCapable"].yes && !number["routingReady"].yes))
  }

  private var routing: ChatValue? {
    number["operation"]["kind"].text == "routing" ? number["operation"] : nil
  }

  private var step: String {
    if number["teamId"].text.isEmpty { return "team" }
    return routing.map { "resume:" + $0.id } ?? "routing"
  }

  var body: some View {
    let state = routing?["state"].text ?? ""
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if needed {
        NessieSection {
          NessieListRow(
            adminText("sms.numberSetupTitle"),
            subtitle: [
              number["smsCapable"].yes ? adminText("sms.numberSetupExplanation") : "",
              number["teamId"].text.isEmpty ? adminText("sms.assigningTeam") : adminText("sms.settingUpMessaging"),
            ].filter { !$0.isEmpty }.joined(separator: "\n"),
            leading: .icon(.settings, tone: .accent), subtitleLines: 6)
        }
        OrgProblem(action: action)
        if action.error != nil { OrgButton(title: adminText("sms.continueSetup")) { run() } }
      } else {
        LoadStandIn()
      }
    }
    .task(id: "\(needed)|\(step)|\(state)|\(action.busy)") {
      // Each saved setup step starts once.
      guard needed, started != step, !action.busy, state != "dispatching" else { return }
      run()
    }
  }

  private func run() {
    started = step
    let numberPath = "numbers/" + adminSegment(number.id)
    action.run(message: { OrgPhones.message(desk.session, $0) }) {
      if number["teamId"].text.isEmpty {
        try await desk.act(
          numberPath + "/settings",
          [
            "name": number["name"].text, "description": number["description"].text, "teamId": teamID,
            "revision": number["revision"].count,
          ])
      } else if let routing, routing["state"].text != "failed" {
        try await desk.act("operations/" + adminSegment(routing.id) + "/resume")
      } else {
        try await desk.act(
          numberPath + "/routing",
          ["revision": number["revision"].count, "idempotencyKey": UUID().uuidString.lowercased()])
      }
    }
  }
}

/// A number's name, and pausing or giving it up.
private struct OrgNumberSettings: View {
  private static let unsettled = OrgPhones.moving + [
    "reserved", "awaiting_payment", "acquisition_billing_pending", "released_billing_pending",
    "payment_cancellation_pending",
  ]

  let desk: OrgPhoneDesk
  let number: ChatValue
  @StateObject private var action = OrgAction()
  @State private var editing = false
  @State private var releasing = false
  @State private var releaseKey = UUID().uuidString.lowercased()

  var body: some View {
    let texts = number["smsCapable"].yes
    let paused = number["status"].text == "paused"
    let pending = Self.unsettled.contains(number["operation"]["state"].text)
    // The setup above continues this one.
    let settingUp =
      number["operation"]["kind"].text == "routing" && number["teamId"].text == desk.session.viewer.teamID
    let disabled = !number["canManage"].yes || action.busy || pending
    let unavailable = disabled || number["status"].text == "unacquired"
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if pending, !settingUp {
        OrgPhoneOperation(desk: desk, operation: number["operation"], number: number)
      }
      NessieSection {
        NessieListRow(
          adminText("sms.editNumber"), leading: .icon(.pencil), accessory: .chevron
        ) { editing = true }
        .disabled(disabled)
        if texts {
          NessieListRow(
            adminText("sms.internationalSms"),
            subtitle: adminText("sms.internationalSupport").replacingOccurrences(of: "<support>", with: "")
              .replacingOccurrences(of: "</support>", with: ""),
            leading: .icon(.globe), accessory: .chevron, subtitleLines: 3
          ) { desk.session.openExternal("mailto:support@nessie.works") }
        }
      }
      NessieSection(
        adminText("sms.numberLifecycle"),
        footer: texts ? adminText("sms.releaseExplanation") : adminText("sms.voiceReleaseExplanation")
      ) {
        NessieListRow(pauseTitle(texts, paused), leading: .icon(paused ? .play : .pause)) { pause(!paused) }
          .disabled(unavailable)
        NessieListRow(adminText("sms.releaseNumber"), leading: .icon(.trash, tone: .danger), destructive: true) {
          releasing = true
        }
        .disabled(unavailable)
      }
      OrgProblem(action: action)
    }
    .nessieSheet(adminText("sms.editNumber"), isPresented: $editing, size: .large) {
      OrgNumberDetails(desk: desk, number: number) { editing = false }
    }
    .nessieConfirm(
      adminText("sms.releaseNumber") + " · " + number["number"].text, isPresented: $releasing,
      message: adminText("sms.liveReleaseConfirm"), confirmTitle: adminText("sms.releaseNumber"),
      cancelTitle: adminText("sms.cancel")
    ) {
      run("release", ["revision": number["revision"].count, "idempotencyKey": releaseKey])
    }
  }

  private func pauseTitle(_ texts: Bool, _ paused: Bool) -> String {
    if texts { return paused ? adminText("sms.resumeSending") : adminText("sms.pauseSending") }
    return paused ? adminText("sms.resumeCalls") : adminText("sms.pauseCalls")
  }

  private func pause(_ paused: Bool) {
    run("pause", ["paused": paused, "revision": number["revision"].count])
  }

  private func run(_ step: String, _ body: [String: Any]) {
    action.run(step, message: { OrgPhones.message(desk.session, $0) }) {
      try await desk.act("numbers/" + adminSegment(number.id) + "/" + step, body)
    }
  }
}

/// A number's name and description. They save by themselves.
private struct OrgNumberDetails: View {
  let desk: OrgPhoneDesk
  let number: ChatValue
  let done: () -> Void
  @StateObject private var action = OrgAction()
  @State private var name: String
  @State private var description: String
  /// What was last sent or shown from the server, so only a person's own edit is saved.
  @State private var held: [String]

  init(desk: OrgPhoneDesk, number: ChatValue, done: @escaping () -> Void) {
    self.desk = desk
    self.number = number
    self.done = done
    let shown = Self.shown(number)
    _name = State(initialValue: shown[0])
    _description = State(initialValue: shown[1])
    _held = State(initialValue: shown)
  }

  private static func shown(_ number: ChatValue) -> [String] {
    let name = number["name"].text
    return [name == number["number"].text ? "" : name, number["description"].text]
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      OrgField(label: adminText("sms.numberName"), text: $name, placeholder: number["number"].text)
      NessieFormField(adminText("sms.description")) {
        NessieTextArea(adminText("sms.description"), text: $description)
      }
      .nessiePageMargin()
      if action.failure?.code == "REVISION_CHANGED" {
        OrgNote(adminText("sms.updatedElsewhere"), tone: .warning)
      } else {
        OrgSaved(action: action)
      }
      OrgButton(title: adminText("sms.done"), primary: true, run: done)
    }
    .task(id: [name, description]) {
      try? await Task.sleep(for: .milliseconds(800))
      if !Task.isCancelled { save() }
    }
    .onDisappear { save() }
  }

  private func save() {
    let sent = [name, description]
    guard sent != held else { return }
    held = sent
    action.run(queues: true, message: { refused($0) }) {
      let current = desk.number(number.id) ?? number
      let trimmed = sent[0].trimmingCharacters(in: .whitespacesAndNewlines)
      let team = current["teamId"].text
      try await desk.act(
        "numbers/" + adminSegment(number.id) + "/settings",
        [
          "name": trimmed.isEmpty ? current["number"].text : trimmed, "description": sent[1],
          "teamId": OrgPhones.orNull(team), "revision": current["revision"].count,
        ])
    }
  }

  private func refused(_ error: Error) -> String {
    if (error as? ChatFailure)?.code == "REVISION_CHANGED", let current = desk.number(number.id) {
      // Somebody else saved first: show what they saved.
      held = Self.shown(current)
      name = held[0]
      description = held[1]
    }
    return OrgPhones.message(desk.session, error)
  }
}
