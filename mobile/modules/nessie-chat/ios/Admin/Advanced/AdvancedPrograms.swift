import NessieUI
import SwiftUI

/// The programs that work in Nessie as this person, how to connect one, and the organisation's own rule and list.
struct AdvancedPrograms: View {
  let session: AdminSession
  let refresh: Int
  let organisation: Bool
  let administers: Bool
  @StateObject private var actions = AdvancedActions()
  @State private var pairing = false
  @State private var offeredCode = ""
  @State private var request: String?
  @State private var arrived = false

  private var version: Int { refresh + actions.version }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      inheritance
      AdvancedText(adminText("settingsConnections.pairedAgents.pairDescription"))
      AdvancedButton(adminText("settingsConnections.pairedAgents.pairAgent"), variant: .primary) { pairing = true }
      AdvancedOutcome(actions: actions)
      AdvancedRead(
        key: "programs", version: version, failure: adminText("settings.pairedAgents.loadFailed"),
        load: { try await session.get(AdvancedProgramRules.base + "credentials")["credentials"].items },
        content: { programs in
          if programs.isEmpty {
            NessieEmptyState(adminText("settingsConnections.pairedAgents.nothingPairedDescription"))
          } else {
            AdvancedProgramList(
              session: session, programs: programs,
              title: adminText("settingsConnections.pairedAgents.programsSignedInAsYou"),
              path: organisation ? "/admin/personal/security/programs/" : "/settings/security/programs/")
          }
        })
      connecting
      if organisation && administers { AdvancedCompanyPrograms(session: session, refresh: refresh) }
    }
    .task { await arrive() }
    .nessieSheet(adminText("settings.pairedAgents.pair"), isPresented: sheet($pairing), size: .large) {
      AdvancedPairProgram(session: session, code: offeredCode) { pairing = false }
    }
    .nessieSheet(
      adminText("settings.pairedAgents.authorizeTitle"), isPresented: sheet(.advancedPresence($request)),
      size: .large
    ) {
      if let request {
        AdvancedAuthorizeProgram(session: session, request: request) { self.request = nil }
      }
    }
  }

  /// Closing a decision reads the list again: it may hold a new program.
  private func sheet(_ shown: Binding<Bool>) -> Binding<Bool> {
    Binding(get: { shown.wrappedValue }, set: { next in
      shown.wrappedValue = next
      if !next {
        offeredCode = ""
        actions.refresh()
      }
    })
  }

  /// A program's own link opens its decision once. Without one, an approval still adding teams carries on.
  private func arrive() async {
    guard !arrived else { return }
    arrived = true
    if let code = session.query["code"], !code.isEmpty {
      offeredCode = code
      pairing = true
    } else if let asked = session.query["authorize"], !asked.isEmpty {
      request = asked
    } else {
      let answer = try? await session.get(AdvancedProgramRules.base + "authorization/in-progress")
      if let open = answer?["requestId"].text, !open.isEmpty, request == nil { request = open }
    }
  }

  private var inheritance: some View {
    AdvancedRead(
      key: "inheritance", version: version,
      failure: adminText("settingsConnections.pairedAgents.inheritanceError"),
      load: { try await session.get(AdvancedProgramRules.base + "inheritance")["enabled"].yes },
      content: { enabled in
        NessieSection {
          NessieSwitchRow(
            adminText("settingsConnections.pairedAgents.inheritanceTitle"),
            detail: adminText("settingsConnections.pairedAgents.inheritanceDescription"),
            isOn: Binding(get: { enabled }, set: { inherit($0) }), isBusy: actions.busy == "inherit")
        }
      })
  }

  private func inherit(_ next: Bool) {
    actions.run(
      "inherit", saying: adminText("settingsConnections.pairedAgents.inheritanceError"), exactly: true
    ) {
      try await session.post(AdvancedProgramRules.base + "inheritance", ["enabled": next])
      actions.refresh()
    }
  }

  @ViewBuilder private var connecting: some View {
    let address = session.api.endpoint.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")) + "/mcp"
    AdvancedFold(
      adminText("settingsConnections.pairedAgents.connectApps.title"),
      detail: adminText("settingsConnections.pairedAgents.connectApps.description")
    ) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        AdvancedCopyField(
          label: adminText("settingsConnections.pairedAgents.connectApps.address"), value: address)
        AdvancedText(adminText("settingsConnections.pairedAgents.connectApps.chatgpt"))
        AdvancedText(adminText("settingsConnections.pairedAgents.connectApps.claude"))
        AdvancedCopyField(
          label: adminText("settingsConnections.pairedAgents.connectApps.claudeCode"),
          value: "claude mcp add --transport http nessie " + address)
        AdvancedButton(
          adminText("settingsConnections.pairedAgents.connectApps.guide"), icon: .externalLink
        ) { session.openExternal("https://nessie.works/docs/connect") }
      }
    }
  }
}

/// Programs with what each may do and until when, and the way to end one.
struct AdvancedProgramList: View {
  let session: AdminSession
  let programs: [ChatValue]
  var title: String?
  let path: String

  var body: some View {
    AdvancedPages(programs, id: \.id, title: title) { program in
      let state = AdvancedProgramRules.lifecycle(program)
      NessieListRow(
        program["label"].text, subtitle: about(program),
        accessory: .pill(
          adminText("settings.pairedAgents.lifecycle." + state), tone: state == "active" ? .success : .neutral),
        subtitleLines: 8
      ) { session.open(path + advancedSegment(program.id)) }
    }
  }

  private func about(_ program: ChatValue) -> String {
    let owner = program["user"]["displayName"].text
    let teams = program["allTeams"].yes
      ? adminText("settings.pairedAgents.allTeams")
      : program["teams"].items.map { $0["name"].text }.joined(separator: ", ")
    let access = [
      owner.isEmpty ? "" : adminText("settings.pairedAgents.worksAs", ["name": owner]),
      AdvancedProgramRules.summary(AdvancedProgramRules.held(program)), teams
    ]
    let times = [AdvancedProgramRules.lastUsed(program), AdvancedProgramRules.ends(program)]
    return [access, times].map { $0.filter { !$0.isEmpty }.joined(separator: " · ") }.joined(separator: "\n")
  }
}

/// Whether people here may pair programs at all, and every program paired in the organisation.
private struct AdvancedCompanyPrograms: View {
  let session: AdminSession
  let refresh: Int
  @StateObject private var actions = AdvancedActions()

  private static let key = "agents.pairing"

  var body: some View {
    NessieSectionHeader(adminText("settings.pairedAgents.orgListTitle"))
    AdvancedText(adminText("settings.pairedAgents.organizationIntro"))
    AdvancedRead(
      key: "pairing", version: refresh + actions.version,
      failure: adminText("settings.pairedAgents.loadFailed"),
      load: { try await session.advancedSetting(Self.key, scope: "organization") },
      content: { setting in rule(setting) })
    AdvancedOutcome(actions: actions)
    AdvancedRead(
      key: "company-programs", version: refresh + actions.version,
      failure: adminText("settings.pairedAgents.loadFailed"),
      load: { try await session.get(AdvancedProgramRules.base + "org-credentials") },
      content: { answer in
        if answer["discoveryComplete"] == .flag(false) {
          AdvancedNotice(adminText("settings.pairedAgents.discoveryIncomplete"), tone: .warning)
        }
        let programs = answer["credentials"].items
        if programs.isEmpty {
          NessieEmptyState(adminText("settings.pairedAgents.emptyOrganization"))
        } else {
          AdvancedProgramList(
            session: session, programs: programs,
            path: "/admin/security/programs/")
        }
      })
  }

  private func rule(_ setting: AdvancedSetting?) -> some View {
    let value = setting?.value ?? .null
    let allowed = value.advancedIsNull || value["allowed"].yes
    return NessieSection {
      NessieSwitchRow(
        adminText("settings.pairedAgents.allowPairing"),
        detail: allowed
          ? adminText("settings.pairedAgents.organizationPairingAllowed")
          : adminText("settings.pairedAgents.organizationPairingUnavailable"),
        isOn: Binding(get: { allowed }, set: { allow($0) }), isBusy: actions.busy != nil)
        .disabled(setting?.canEdit != true)
    }
  }

  /// An organisation that says no is locked: a team or a person must not override it.
  private func allow(_ next: Bool) {
    actions.run("allow", saying: adminText("settings.pairedAgents.saveFailed"), exactly: true) {
      try await session.writeAdvancedSetting(
        Self.key, scope: "organization", value: ["allowed": next], locked: !next)
      actions.refresh()
    }
  }
}
