import NessieUI
import SwiftUI

/// Whose number it is, and who answers its texts and calls.
struct OrgNumberRouting: View {
  let desk: OrgPhoneDesk
  let number: ChatValue
  /// Another reading of the same number to bring up to date after a write.
  var changed: () async -> Void = {}
  @StateObject private var owner = OrgAction()
  @StateObject private var texts = OrgAction()
  @StateObject private var calls = OrgAction()
  @State private var owning = false

  private var path: String {
    "teams/" + adminSegment(number["teamId"].text) + "/numbers/" + adminSegment(number.id)
  }
  private var manages: Bool { number["canManage"].yes }
  private var busy: Bool { owner.busy || texts.busy || calls.busy }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if manages {
        NessieSection {
          NessieListRow(
            adminText("sms.numberOwner"), subtitle: OrgPhones.owner(number), leading: .icon(.person),
            accessory: .chevron
          ) { owning = true }
          .disabled(busy)
        }
        OrgProblem(action: owner)
        OrgLoaded(
          session: desk.session, path: OrgPhones.base + path + "/agent-candidates",
          failure: adminText("sms.loadFailed")
        ) { candidates, _ in
          let allowed = Set(
            candidates["data"]["agents"].items.map { $0["agentId"].text }
              + [number["agentId"].text, number["voiceAgentId"].text])
          OrgLoaded(
            session: desk.session, path: OrgAgentChoices.path, failure: adminText("sms.loadFailed")
          ) { agents, _ in
            destinations(
              agents["data"].items.filter { allowed.contains($0.id) }.map { NessieOption($0.id, $0["name"].text) })
          }
        }
      } else {
        destinations([])
      }
    }
    .nessieSheet(adminText("sms.numberOwner"), isPresented: $owning, size: .large) {
      OrgNumberOwner(session: desk.session, number: number) { subject in
        owning = false
        own(subject)
      }
    }
  }

  @ViewBuilder private func destinations(_ agents: [NessieOption<String>]) -> some View {
    if number["smsCapable"].yes {
      NessieSection(footer: adminText("sms.incomingVerifiedOnly")) { textRow(agents) }
      if let failure = texts.failure, failure.status == 503,
        ["PREPAID_UNAVAILABLE", "UOA_BILLING_UNCONFIGURED"].contains(failure.code) {
        OrgNote(adminText("sms.prepaid.agentBillingUnavailable"), tone: .danger)
      } else {
        OrgProblem(action: texts)
      }
    }
    NessieSection(footer: adminText("sms.voiceServiceExplanation")) { callRow(agents) }
    OrgProblem(action: calls)
  }

  private var personal: Bool { !number["personalOwnerSubject"].text.isEmpty }
  /// Who answers when no agent is chosen.
  private var nobody: String { personal ? OrgPhones.assistant(number) : adminText("sms.clientsInbox") }

  private func textRow(_ agents: [NessieOption<String>]) -> some View {
    let agent = number["agentId"].text
    // Choosing somebody also turns their replies on, so a choice without them can be made again.
    let settled = number["automaticReplies"].yes || (!personal && agent.isEmpty)
    return OrgPickRow(
      label: adminText("sms.incomingDestination"), value: settled ? agent : "?", empty: OrgPhones.destination(number),
      options: [NessieOption("", nobody)] + agents, busy: !manages || busy || !number["routingReady"].yes
    ) { chosen in
      let answers = personal || !chosen.isEmpty
      send(
        texts, "",
        [
          "agentId": OrgPhones.orNull(chosen), "mode": answers ? "auto" : "on_request",
          "revision": number["revision"].count, "prepaidConsent": answers,
        ])
    }
  }

  private func callRow(_ agents: [NessieOption<String>]) -> some View {
    let off = "texts-only"
    let agent = number["voiceAgentId"].text
    let absent = !number["voiceAllowed"].yes || (agent.isEmpty && !personal)
    let none = number["smsCapable"].yes ? adminText("sms.voiceTextsOnly") : adminText("sms.callsOff")
    let name = number["voiceAgentName"].text
    return OrgPickRow(
      label: adminText("sms.voiceDestination"), value: absent ? off : agent, empty: name.isEmpty ? nobody : name,
      options: [NessieOption(off, none)] + (personal ? [NessieOption("", nobody)] : []) + agents,
      busy: !manages || busy || number["voiceCapable"] == .flag(false)
    ) { chosen in
      let answers = chosen != off
      send(
        calls, "/voice-agent",
        [
          "agentId": OrgPhones.orNull(answers ? chosen : ""), "allowed": answers,
          "revision": number["revision"].count,
        ])
    }
  }

  private func own(_ subject: String?) {
    send(owner, "/owner", ["ownerSubject": OrgPhones.orNull(subject ?? ""), "revision": number["revision"].count])
  }

  private func send(_ action: OrgAction, _ tail: String, _ body: [String: Any]) {
    let target = path + tail
    action.run(message: { OrgPhones.message(desk.session, $0) }) {
      try await desk.act(target, body)
      await changed()
    }
  }
}

/// Whose number it is: the team's, mine, or a teammate's.
private struct OrgNumberOwner: View {
  let session: AdminSession
  let number: ChatValue
  let choose: (String?) -> Void
  @State private var people: [ChatValue]?
  @State private var failed = false
  @State private var attempt = 0
  @State private var filter = ""

  var body: some View {
    NessieSection { NessieListRow(OrgPhones.owner(number), leading: .icon(.phone), accessory: .check) }
    if !number["personalOwnerSubject"].text.isEmpty {
      OrgNote(adminText("sms.numberRemoveOwnerFirst"))
      OrgButton(title: adminText("sms.numberTeamOwner")) { choose(nil) }
    } else {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if let people {
          roster(people)
        } else if failed {
          NessieErrorState(adminText("sms.numberOwnerRosterUnavailable"), layout: .inline) { attempt += 1 }
        } else {
          NessieSpinner().frame(maxWidth: .infinity)
        }
      }
      .task(id: attempt) { await read() }
    }
  }

  @ViewBuilder private func roster(_ people: [ChatValue]) -> some View {
    let me = people.first { $0["userId"].text == session.viewer.userID }
    let term = filter.trimmingCharacters(in: .whitespaces)
    let shown = people.filter { person in
      person != me
        && (term.isEmpty
          || [OrgPhones.name(person), person["email"].text].contains { $0.localizedCaseInsensitiveContains(term) })
    }
    if let me {
      NessieSection {
        NessieListRow(adminText("sms.numberMyPersonal"), leading: .icon(.person)) { choose(me["uoaSub"].text) }
      }
    }
    NessieSearchField(text: $filter, placeholder: adminText("sms.numberSearchTeammate")).nessiePageMargin()
    if shown.isEmpty {
      NessieEmptyState(adminText("common.noMatches"), icon: .search)
    } else {
      OrgPaged(rows: shown) { page in
        NessieSection(adminText("sms.numberOtherPersonal")) {
          ForEach(page, id: \.self) { person in
            NessieListRow(OrgPhones.name(person), subtitle: person["email"].text) { choose(person["uoaSub"].text) }
          }
        }
      }
    }
  }

  @MainActor private func read() async {
    failed = false
    do {
      people = try await OrgPhones.roster(session, status: "ACTIVE")
    } catch {
      if !Task.isCancelled { failed = true }
    }
  }
}

/// The team credits a number's incoming texts may use.
struct OrgNumberPrepaid: View {
  let desk: OrgPhoneDesk
  let number: ChatValue
  @StateObject private var action = OrgAction()
  @StateObject private var check = OrgAction()
  @State private var credits = ""
  @State private var attempted = false
  /// The key of a request is kept while the request is the same, so sending it again sets nothing aside twice.
  @State private var attempt: (signature: String, key: String)?

  private var path: String {
    "teams/" + adminSegment(number["teamId"].text) + "/numbers/" + adminSegment(number.id) + "/prepaid"
  }

  var body: some View {
    OrgLoaded(
      session: desk.session, path: OrgPhones.base + path, failure: adminText("sms.loadFailed")
    ) { answer, reload in
      let status = answer["data"]
      let incoming = status["incoming"].text
      NessieSection(
        adminText("sms.prepaid.title"),
        footer: adminText("sms.prepaid.explanation", ["team": number["teamName"].text])
      ) {
        NessieListRow(
          adminText("sms.prepaid.incoming.\(incoming)"), subtitle: detail(status), titleLines: 4, subtitleLines: 8)
        NessieListRow(adminText("sms.checkStatus"), leading: .icon(.refresh)) {
          check.run(message: { OrgBillings.message(desk.session, $0) }) {
            try await desk.act(path + "/reconcile")
            reload()
          }
        }
        .disabled(action.busy || check.busy)
      }
      OrgProblem(action: check)
      if incoming != "retired" { form(reload) }
    }
  }

  private func detail(_ status: ChatValue) -> String {
    let recovery = status["incomingRecovery"].text
    let reserved = status["reservedCredits"].text
    var lines: [String] = []
    if !recovery.isEmpty, recovery != "clear" { lines.append(adminText("sms.prepaid.recovery.\(recovery)")) }
    if !reserved.isEmpty { lines.append(adminText("sms.prepaid.reserved", ["credits": reserved])) }
    if !number["agentId"].text.isEmpty {
      lines.append(
        status["outgoing"].text == "active"
          ? adminText("sms.prepaid.agentActive") : adminText("sms.prepaid.agentUnavailable"))
    }
    return lines.joined(separator: "\n")
  }

  private var amount: String { credits.replacingOccurrences(of: ",", with: ".") }

  private var isValid: Bool {
    amount.count <= 80
      && amount.range(of: "^(?:[1-9]\\d*(?:\\.\\d+)?|0\\.\\d*[1-9]\\d*)$", options: .regularExpression) != nil
  }

  @ViewBuilder private func form(_ reload: @escaping () -> Void) -> some View {
    let problem =
      credits.isEmpty ? adminText("common.required") : adminText("sms.prepaid.amountGreaterThanZero")
    OrgField(
      label: adminText("sms.prepaid.additionalCredits"), text: $credits, required: true,
      help: adminText("sms.prepaid.reserveHelp"), error: attempted && !isValid ? problem : nil, limit: 80
    )
    .keyboardType(.decimalPad)
    if action.failure?.status == 402, action.failure?.code == "BILLING_SMS_INSUFFICIENT_CREDITS" {
      OrgNote(adminText("sms.prepaid.insufficient"), tone: .warning)
      OrgCreditRecovery(session: desk.session)
    } else {
      OrgProblem(action: action)
    }
    if action.state == .saved, !attempted { OrgNote(adminText("sms.prepaid.saved"), tone: .success) }
    OrgButton(
      title: adminText("sms.prepaid.reserve"), primary: true, loading: action.busy, disabled: check.busy
    ) { reserve(reload) }
  }

  private func reserve(_ reload: @escaping () -> Void) {
    attempted = true
    guard isValid, number["canManage"].yes else { return }
    let revision = number["revision"].count
    let signature = [amount, String(revision), number["agentId"].text].joined(separator: "|")
    let key = attempt?.signature == signature ? attempt?.key ?? "" : UUID().uuidString.lowercased()
    attempt = (signature, key)
    let body: [String: Any] = [
      "revision": revision, "idempotencyKey": key, "reserveCredits": amount, "authorizeAgent": false,
    ]
    action.run(message: { OrgBillings.message(desk.session, $0) }) {
      try await desk.act(path, body)
      credits = ""
      attempt = nil
      attempted = false
      reload()
    }
  }
}

/// What to do about credits that ran out. This app sells none (App Store rules), so a manager writes to support.
private struct OrgCreditRecovery: View {
  let session: AdminSession

  var body: some View {
    OrgLoaded(
      session: session, path: OrgBillings.path("/capability"), failure: adminText("billing.recovery.unavailable")
    ) { answer, _ in
      if answer["data"]["canManageBilling"].yes {
        OrgButton(title: adminText("billing.recovery.contactSupport")) {
          session.openExternal("mailto:support@nessie.works")
        }
      } else {
        OrgNote(adminText("billing.recovery.member"))
      }
    }
  }
}
