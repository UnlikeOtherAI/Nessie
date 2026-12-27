import NessieUI
import SwiftUI

/// What a person decides when a program asks to work as them. Approvals start unticked and are ticked one by one.
@MainActor
final class AdvancedConsent: ObservableObject {
  @Published private(set) var request: ChatValue = .null
  @Published private(set) var individual = false
  @Published private(set) var chosen = Set<String>()
  @Published private(set) var chosenApprovals = Set<String>()
  @Published private(set) var allTeams = false
  @Published var avatar = false
  @Published var mailboxes = Set<String>()
  @Published private(set) var mailVersion = 0

  func recoverMailboxes(_ error: Error) -> String? {
    guard (error as? ChatFailure)?.code == "MAILBOX_SELECTION_INVALID" else { return nil }
    mailboxes = []
    mailVersion += 1
    return adminText("settings.pairedAgents.mail.chooseAgain")
  }

  func ask(_ next: ChatValue) {
    request = next
    individual = false
    chosen = Set(Self.offered(next).filter { !AdvancedProgramRules.approvals.contains($0) })
    chosenApprovals = []
    allTeams = false
    avatar = false
    mailboxes = []
  }

  private static func offered(_ request: ChatValue) -> [String] {
    let asked = request["requestedScopes"].items.map(\.text)
    return AdvancedProgramRules.scopes.filter { asked.contains($0) }
  }

  var eligible: [String] {
    Self.offered(request).filter { !AdvancedProgramRules.approvals.contains($0) }
  }
  var approvals: [String] {
    Self.offered(request).filter { AdvancedProgramRules.approvals.contains($0) }
  }
  var granted: [String] {
    Self.offered(request).filter { chosen.contains($0) || chosenApprovals.contains($0) }
  }
  var readsMail: Bool { granted.contains { AdvancedProgramRules.mail.contains($0) } }

  func choose(individually: Bool) {
    individual = individually
    chosen = individually ? [] : Set(eligible)
  }

  func chooseAll(_ all: Bool) { chosen = all ? Set(eligible) : [] }

  func toggle(_ scope: String) {
    if AdvancedProgramRules.approvals.contains(scope) {
      chosenApprovals.formSymmetricDifference([scope])
    } else {
      chosen.formSymmetricDifference([scope])
    }
  }

  func reach(allTeams next: Bool) {
    avatar = false
    allTeams = next
  }

  /// The avatar permission is offered only for the very team this person is looking at.
  func avatarTeam(_ viewer: AdminViewer) -> AdvancedTeam? {
    let offer = request["teamAvatarConsent"]
    guard !allTeams, !offer.advancedIsNull, offer["teamId"].text == viewer.teamID,
          offer["organizationId"].text == viewer.organizationID,
          let team = AdvancedTeam.current(viewer), !team.label.isEmpty, !team.organizationName.isEmpty
    else { return nil }
    let matches = viewer.isUOA
      ? team.id == offer["uoaTeamId"].text && (team.nessieID.isEmpty || team.nessieID == offer["teamId"].text)
      : team.id == offer["teamId"].text
    return matches ? team : nil
  }

  func decision(_ approve: Bool, viewer: AdminViewer) -> [String: Any] {
    var body: [String: Any] = [
      "approve": approve, "allTeams": approve && allTeams, "scopes": approve ? granted : [String](),
      "mailboxSelections": approve && readsMail ? Array(mailboxes) : [String]()
    ]
    if approve, avatar, avatarTeam(viewer) != nil {
      body["teamAvatarConsent"] = request["teamAvatarConsent"]["proof"].text
    }
    return body
  }
}

/// Who asks, for how long, in which teams, and every permission it may be given.
struct AdvancedConsentControls: View {
  let session: AdminSession
  @ObservedObject var consent: AdvancedConsent
  let busy: Bool

  private var request: ChatValue { consent.request }
  private var program: String { request["clientName"].text }

  var body: some View {
    NessieSection {
      NessieListRow(asking, subtitle: worksIn, titleLines: 6, subtitleLines: 3)
    }
    AdvancedNotice(
      request["redirectHost"].text.isEmpty
        ? adminText("settings.pairedAgents.verifyClient")
        : adminText("settings.pairedAgents.verifyRedirect", ["host": request["redirectHost"].text]),
      tone: .warning)
    teams
    permissions
    if consent.readsMail {
      AdvancedMailChoices(
        session: session, request: program, chosen: $consent.mailboxes, busy: busy, version: consent.mailVersion)
    }
  }

  private var asking: String {
    let term = request["lastsWhileUsed"].yes
      ? adminText("settings.pairedAgents.wantsToWorkWhileUsed")
      : adminText(
        "settings.pairedAgents.wantsToWorkUntil",
        ["date": AdvancedCopy.day(request["credentialExpiresAt"].text)])
    return program + term
  }

  private var worksIn: String {
    adminText("settings.pairedAgents.worksInTeam", [
      "name": session.viewer.displayName, "team": AdvancedTeam.currentName(session.viewer)
    ])
  }

  @ViewBuilder private var teams: some View {
    let only = request["resourceTeamId"].text
    if !only.isEmpty {
      AdvancedNotice(adminText("settings.pairedAgents.singleTeam", ["team": only]))
    } else {
      let others = AdvancedTeam.others(session.viewer)
      NessieSection {
        NessieSwitchRow(
          adminText("settings.pairedAgents.allTeams"),
          detail: consent.allTeams ? nil : adminText(
            "settings.pairedAgents.singleTeam", ["team": AdvancedTeam.currentName(session.viewer)]),
          isOn: Binding(get: { consent.allTeams }, set: { consent.reach(allTeams: $0) }))
          .disabled(busy)
      }
      if consent.allTeams {
        AdvancedNotice(adminText("settings.pairedAgents.allTeamsWarning"), tone: .warning)
      } else if others > 0 {
        AdvancedText(AdvancedCopy.adminCount("settings.pairedAgents.otherTeamsExcluded", others))
      }
    }
  }

  @ViewBuilder private var permissions: some View {
    let each = consent.individual || !consent.approvals.isEmpty
    let all = consent.eligible.allSatisfy { consent.chosen.contains($0) }
    if !consent.eligible.isEmpty && each {
      AdvancedButton(
        all ? adminText("settings.pairedAgents.clearAll") : adminText("settings.pairedAgents.tickAll"),
        disabled: busy
      ) { consent.chooseAll(!all) }
    }
    NessieSection {
      if consent.approvals.isEmpty {
        NessieSwitchRow(
          adminText("settings.pairedAgents.allRequested"),
          detail: adminText("settings.pairedAgents.chooseIndividually"),
          isOn: Binding(get: { !consent.individual }, set: { consent.choose(individually: !$0) }))
      }
      if each {
        ForEach(consent.eligible, id: \.self) { scope in permission(scope, held: consent.chosen.contains(scope)) }
      } else if !consent.eligible.isEmpty {
        NessieListRow(
          adminText("settings.pairedAgents.ableTo"),
          subtitle: consent.eligible.map { AdvancedProgramRules.label($0) }
            .joined(separator: adminText("settings.pairedAgents.scopeSummary.separator")),
          subtitleLines: 30)
      }
      ForEach(consent.approvals, id: \.self) { scope in
        permission(scope, held: consent.chosenApprovals.contains(scope))
      }
      if let team = consent.avatarTeam(session.viewer) {
        NessieSwitchRow(
          adminText("settings.pairedAgents.teamAvatar.label"),
          detail: adminText("settings.pairedAgents.teamAvatar.detail", [
            "program": program, "team": team.label, "organization": team.organizationName
          ]), isOn: $consent.avatar)
      }
    }
    .disabled(busy)
  }

  private func permission(_ scope: String, held: Bool) -> some View {
    let templates = scope == "agents_write" && session.viewer.superAdmin
      ? " " + adminText("settings.pairedAgents.superUserTemplates") : ""
    return NessieSwitchRow(
      AdvancedProgramRules.label(scope), detail: AdvancedProgramRules.detail(scope) + templates,
      isOn: Binding(get: { held }, set: { if $0 != held { consent.toggle(scope) } }))
  }
}

/// Which mailboxes of the team in use a program may read. None is ticked until the person ticks it.
struct AdvancedMailChoices: View {
  let session: AdminSession
  let request: String
  @Binding var chosen: Set<String>
  let busy: Bool
  var version = 0

  var body: some View {
    let team = AdvancedTeam.currentName(session.viewer)
    NessieSectionHeader(adminText("settings.pairedAgents.mail.chooseTitle", ["team": team]))
    AdvancedNotice(
      adminText("settings.pairedAgents.mail.automatic") + " " + adminText("settings.pairedAgents.mail.retention"),
      tone: .warning)
    AdvancedRead(
      key: "mail-choices-\(request)-\(version)",
      failure: adminText("settings.pairedAgents.mail.loadFailed"),
      load: {
        let boxes = try await session.get(AdvancedProgramRules.base + "mailboxes").items
        chosen.formIntersection(boxes.map { $0["selectionToken"].text })
        return boxes
      },
      content: { boxes in
        if boxes.isEmpty {
          NessieEmptyState(adminText("settings.pairedAgents.mail.noneToChoose", ["team": team]))
        } else {
          NessieSection {
            ForEach(boxes.map { AdvancedKeyed(id: $0["selectionToken"].text, item: $0) }) { box in
              NessieChoiceRow(
                box.item["label"].text, detail: AdvancedProgramRules.mailbox(box.item), kind: .multiple,
                isSelected: chosen.contains(box.id)
              ) { chosen.formSymmetricDifference([box.id]) }
            }
          }
          .disabled(busy)
        }
      })
    AdvancedText(
      adminText("settings.pairedAgents.mail.later") + " " + adminText("settings.pairedAgents.mail.clientsHistory"))
  }
}

/// Allow or refuse. Allowing needs a team to work in and at least one permission.
struct AdvancedConsentDecision: View {
  let session: AdminSession
  @ObservedObject var consent: AdvancedConsent
  let busy: Bool
  let decide: (Bool) -> Void

  private var ready: Bool {
    !session.viewer.raw["context"]["projectId"].text.isEmpty && !session.viewer.teamID.isEmpty
  }

  var body: some View {
    if !ready { AdvancedNotice(adminText("settings.pairedAgents.chooseContext"), tone: .warning) }
    AdvancedButton(adminText("settings.pairedAgents.dontAllow"), disabled: busy) { decide(false) }
    AdvancedButton(
      busy ? adminText("settings.pairedAgents.connecting") : adminText("settings.pairedAgents.allow"),
      variant: .primary, loading: busy, disabled: !ready || consent.granted.isEmpty
    ) { decide(true) }
  }
}

/// The code a program printed, then the decision on it. The code works once.
struct AdvancedPairProgram: View {
  let session: AdminSession
  let code: String
  let close: () -> Void
  @StateObject private var actions = AdvancedActions()
  @StateObject private var consent = AdvancedConsent()
  @State private var typed = ""
  @State private var reviewing = ""
  @State private var invalid = false
  @State private var allowed: Bool?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let allowed {
        AdvancedNotice(
          allowed ? adminText("settings.pairedAgents.allowed") : adminText("settings.pairedAgents.refused"),
          tone: .success)
        AdvancedButton(adminText("settings.pairedAgents.done"), variant: .primary, action: close)
      } else if !reviewing.isEmpty {
        AdvancedConsentControls(session: session, consent: consent, busy: actions.busy != nil)
        AdvancedOutcome(actions: actions)
        AdvancedConsentDecision(
          session: session, consent: consent, busy: actions.busy != nil, decide: { decide($0) })
      } else {
        AdvancedText(adminText("settings.pairedAgents.dialogDescription"))
        AdvancedInput(
          label: adminText("settings.pairedAgents.code"), text: $typed, required: true,
          error: invalid ? adminText("settings.pairedAgents.invalidCode") : nil, code: true)
        AdvancedOutcome(actions: actions)
        AdvancedButton(
          adminText("settings.pairedAgents.reviewCode"), variant: .primary, loading: actions.busy != nil
        ) { review() }
      }
    }
    .task {
      guard typed.isEmpty, !code.isEmpty else { return }
      typed = code
      review()
    }
  }

  private func review() {
    let next = typed.uppercased().filter { !$0.isWhitespace && $0 != "-" }
    invalid = next.count != 8 || !next.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber) }
    guard !invalid else { return }
    actions.run("review") {
      do {
        let path = advancedPath(AdvancedProgramRules.base + "pending", [("code", next)])
        consent.ask(try await session.get(path))
        reviewing = next
      } catch let refusal as ChatFailure where refusal.refusedDefinitively && refusal.status != 401 {
        invalid = true
      }
    }
  }

  private func decide(_ approve: Bool) {
    var body = consent.decision(approve, viewer: session.viewer)
    body["userCode"] = reviewing
    actions.run(
      "decide", saying: adminText("settings.pairedAgents.decisionFailed"), exactly: true,
      recover: consent.recoverMailboxes
    ) { [body] in
      try await session.post(AdvancedProgramRules.base + "decide", body)
      allowed = approve
    }
  }
}
