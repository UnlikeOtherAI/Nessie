import NessieUI
import SwiftUI

/// Automatic team access after sign-in: the domains an organisation controls, and the teams each one adds
/// people to. `team` is set for a team's own admin, who only decides whether a domain adds to that team.
struct OrgAutomaticMembership: View {
  let session: AdminSession
  let team: OrgTeamRef?
  let highlighted: String?
  @StateObject private var action = OrgAction()

  static let base = "/api/v1/identity/organization/automatic-membership"
  static let teamBase = "/api/v1/identity/team/automatic-membership"

  private var path: String { team.map { Self.teamBase + "?team=" + orgQuery($0.id) } ?? Self.base }

  var body: some View {
    OrgLoaded(
      session: session, path: path, failure: adminText("settings.automaticMembership.loadFailed"),
      discardOnFailure: true,
      poll: { answer in
        let moving = answer["data"]["domains"].items.contains {
          ["queued", "running"].contains($0["reconciliation"]["status"].text)
        }
        return moving ? 4 : nil
      }
    ) { answer, reload in
      let data = answer["data"]
      let manages = data["permissions"]["manageDomains"].yes
      let domains = data["domains"].items
      OrgNote(adminText("settings.automaticMembership.lede"))
      if !manages || !action.domainRejected { OrgProblem(action: action) }
      if manages {
        OrgProvisioning(session: session, action: action, enabled: data["provisioningEnabled"].yes, reload: reload)
        OrgNewDomain(session: session, action: action, reload: reload)
      } else if !data["provisioningEnabled"].yes {
        OrgNote(adminText("settings.automaticMembership.pausedByAdmin"), tone: .warning)
      }
      if domains.isEmpty {
        NessieEmptyState(
          adminText("settings.automaticMembership.noDomains"),
          message: manages
            ? adminText("settings.automaticMembership.noDomainsOwnerHelp")
            : adminText("settings.automaticMembership.noDomainsTeamHelp"),
          icon: .globe)
      }
      ForEach(ordered(domains), id: \.id) { domain in
        OrgDomain(
          session: session, action: action, team: team, domain: domain, permissions: data["permissions"],
          teams: data["teamOptions"].items, highlighted: highlighted, reload: reload)
      }
    }
  }

  /// The rule an alert pointed at leads.
  private func ordered(_ domains: [ChatValue]) -> [ChatValue] {
    guard let highlighted else { return domains }
    let leads = domains.filter { $0["rules"].items.contains { $0.id == highlighted } }
    return leads + domains.filter { !leads.contains($0) }
  }
}

extension OrgAction {
  fileprivate var domainRejected: Bool { failure?.code == "AUTOMATIC_MEMBERSHIP_DOMAIN_REJECTED" }

  /// One change to automatic access, read back afterwards.
  func membership(
    _ session: AdminSession, _ reload: @escaping () -> Void, _ work: @escaping @MainActor () async throws -> Void
  ) {
    let failure = adminText("settings.automaticMembership.actionFailed")
    run(message: { session.errorMessage($0, fallback: failure) }) {
      try await work()
      reload()
    }
  }
}

/// The organisation's stop. Turning it off asks; turning it on does not.
private struct OrgProvisioning: View {
  let session: AdminSession
  @ObservedObject var action: OrgAction
  let enabled: Bool
  let reload: () -> Void
  @State private var pausing = false

  var body: some View {
    NessieSection {
      NessieSwitchRow(
        adminText("settings.automaticMembership.addPeopleAutomatically"),
        detail: enabled
          ? adminText("settings.automaticMembership.turnOffHelp")
          : adminText("settings.automaticMembership.pausedOrganization"),
        isOn: Binding(get: { enabled }, set: { if $0 { set(true) } else { pausing = true } })
      )
      .disabled(action.busy)
    }
    .nessieConfirm(
      adminText("settings.automaticMembership.pauseTitle"), isPresented: $pausing,
      message: adminText("settings.automaticMembership.pauseBody"),
      confirmTitle: adminText("settings.automaticMembership.pauseAdding"), cancelTitle: adminText("common.cancel")
    ) { set(false) }
    .onChange(of: enabled) { _, _ in pausing = false }
  }

  private func set(_ on: Bool) {
    action.membership(session, reload) {
      try await session.put(OrgAutomaticMembership.base + "/enabled", ["enabled": on])
    }
  }
}

private struct OrgNewDomain: View {
  let session: AdminSession
  @ObservedObject var action: OrgAction
  let reload: () -> Void
  @State private var domain = ""
  @State private var domainError: String?

  var body: some View {
    OrgField(
      label: adminText("settings.automaticMembership.emailDomain"), text: $domain, required: true,
      help: adminText("settings.automaticMembership.domainHelp"),
      error: action.domainRejected ? adminText("settings.automaticMembership.domainInvalid") : domainError,
      placeholder: "example.com"
    )
    .keyboardType(.URL)
    .disabled(action.busy)
    .onChange(of: domain) { _, _ in
      domainError = nil
      if action.domainRejected { action.reset() }
    }
    OrgButton(
      title: adminText("settings.automaticMembership.addDomainTitle"), primary: true, disabled: action.busy
    ) {
      let given = domain.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !given.isEmpty, given.utf16.count <= 255 else {
        domainError = adminText(given.isEmpty
          ? "settings.automaticMembership.domainRequired" : "settings.automaticMembership.domainInvalid")
        return
      }
      action.membership(session, reload) {
        try await session.post(OrgAutomaticMembership.base + "/domains", ["domain": given])
        domain = ""
      }
    }
  }
}

private struct OrgDomain: View {
  let session: AdminSession
  @ObservedObject var action: OrgAction
  let team: OrgTeamRef?
  let domain: ChatValue
  let permissions: ChatValue
  let teams: [ChatValue]
  let highlighted: String?
  let reload: () -> Void
  @State private var activating = false
  @State private var removing = false

  private var name: String { domain["domain"].text }
  private var status: String { domain["status"].text }
  private var rules: [ChatValue] { domain["rules"].items }
  private var manages: Bool { permissions["manageDomains"].yes }
  private var path: String { OrgAutomaticMembership.base + "/domains/" + orgQuery(domain.id) }

  // The server acts on the current selection. Progress counters can change
  // while the alert is open, but its domain and teams must stay the same.
  private var confirmationTarget: [[String]] {
    [[domain.id, name, status, String(manages)]] + rules.map {
      [$0.id, $0["teamId"].text, $0["teamName"].text, String($0["enabled"].yes)]
    }
  }

  var body: some View {
    let repairs = rules.filter { $0["health"].text == "needs_reauthorization" }
    if !repairs.isEmpty {
      NessieNotice(adminText("settings.automaticMembership.reauthorizationNeeded"), title: name, tone: .warning) {
        ForEach(repairs, id: \.id) { rule in
          NessieButton(
            adminText("settings.automaticMembership.reauthorizeTeam", ["team": rule["teamName"].text]),
            variant: rule.id == highlighted ? .primary : .secondary, size: .compact
          ) { reauthorize(rule.id) }
          .disabled(action.busy || !rule["manageable"].yes)
        }
      }
      .nessiePageMargin()
    }
    NessieSection(
      name, footer: status == "suspended" ? adminText("settings.automaticMembership.pausedNotice") : nil
    ) {
      NessieListRow(
        adminText("settings.automaticMembership.domainStatuses.\(status)"),
        leading: .dot(status == "active" ? .success : status == "suspended" ? .warning : .neutral))
      if manages, ["active", "verified", "suspended"].contains(status) {
        NessieSwitchRow(
          adminText("settings.automaticMembership.addFromDomain", ["domain": name]),
          isOn: Binding(
            get: { status == "active" }, set: { if $0 { activating = true } else { set("suspended") } })
        )
        .disabled(action.busy)
      }
      if team != nil { teamRule }
      if manages {
        NessieListRow(
          adminText("settings.automaticMembership.removeDomain"), leading: .icon(.trash, tone: .danger),
          destructive: true
        ) { removing = true }
        .disabled(action.busy)
      }
    }
    .nessieConfirm(
      adminText("settings.automaticMembership.startAddingTitle"), isPresented: $activating,
      message: adminText("settings.automaticMembership.activateBody", ["domain": name, "teams": chosenTeams]),
      confirmTitle: adminText("settings.automaticMembership.turnOnAndAdd"), cancelTitle: adminText("common.cancel"),
      destructive: false
    ) { set("active") }
    .nessieConfirm(
      adminText("settings.automaticMembership.removeDomainTitle"), isPresented: $removing,
      message: adminText("settings.automaticMembership.removeBody", ["domain": name]),
      confirmTitle: adminText("settings.automaticMembership.removeDomain"), cancelTitle: adminText("common.cancel")
    ) { action.membership(session, reload) { try await session.delete(path) } }
    .onChange(of: confirmationTarget) { _, _ in
      activating = false
      removing = false
    }
    if manages, status == "pending" || status == "suspended" {
      OrgDomainRecord(session: session, action: action, domain: domain, path: path, reload: reload)
    }
    if team == nil { organisationTeams }
  }

  private var chosenTeams: String {
    let names = rules.map { $0["teamName"].text }.joined(separator: ", ")
    return names.isEmpty ? adminText("settings.automaticMembership.selectedTeams") : names
  }

  private var teamRule: some View {
    NessieSwitchRow(
      adminText("settings.automaticMembership.addToTeam", ["domain": name]),
      detail: rules.isEmpty
        ? adminText("settings.automaticMembership.teamNotIncluded")
        : adminText("settings.automaticMembership.domainWillAdd"),
      isOn: Binding(
        get: { !rules.isEmpty },
        set: { on in
          action.membership(session, reload) {
            try await session.put(
              OrgAutomaticMembership.teamBase + "/domains/" + orgQuery(domain.id) + teamQuery, ["enabled": on])
          }
        })
    )
    .disabled(!permissions["manageRules"].yes || action.busy)
  }

  private var teamQuery: String { team.map { "?team=" + orgQuery($0.id) } ?? "" }

  @ViewBuilder private var organisationTeams: some View {
    let attached = rules.map { $0["teamId"].text }
    if teams.isEmpty {
      NessieEmptyState(
        adminText("settings.automaticMembership.noTeamsYet"),
        message: adminText("settings.automaticMembership.createTeamFirst"), icon: .team)
    } else {
      NessieSection(adminText("settings.automaticMembership.teamsToAddPeople")) {
        ForEach(teams, id: \.id) { option in
          let isOn = attached.contains(option.id)
          NessieSwitchRow(
            option["name"].text,
            isOn: Binding(
              get: { isOn },
              set: { on in setTeams(on ? attached + [option.id] : attached.filter { $0 != option.id }) })
          )
          .disabled(!permissions["manageRules"].yes || action.busy)
        }
      }
    }
    if status == "active", !rules.isEmpty { reconciliation }
  }

  @ViewBuilder private var reconciliation: some View {
    let run = domain["reconciliation"]
    let state = run["status"].text
    let moving = state == "queued" || state == "running"
    if run != .null {
      NessieSection {
        NessieListRow(
          adminText("settings.automaticMembership.runStatuses.\(state)"),
          subtitle: adminText(
            "settings.automaticMembership.runSummary",
            Dictionary(
              uniqueKeysWithValues: ["scanned", "matched", "granted", "skipped", "failed"].map {
                ($0, OrgFormat.number(Double(run[$0].count)))
              })),
          leading: .icon(moving ? .refresh : .users), subtitleLines: 4)
      }
      if !run["lastError"].text.isEmpty { OrgNote(run["lastError"].text, tone: .warning) }
    }
    if manages {
      OrgButton(
        title: run == .null
          ? adminText("settings.automaticMembership.addExistingPeople")
          : moving
            ? adminText("settings.automaticMembership.stopAdding") : adminText("settings.automaticMembership.runAgain"),
        disabled: action.busy
      ) {
        action.membership(session, reload) {
          if moving {
            try await session.delete(OrgAutomaticMembership.base + "/reconciliations/" + orgQuery(run.id))
          } else {
            try await session.post(path + "/reconciliations")
          }
        }
      }
    }
  }

  private func set(_ next: String) {
    action.membership(session, reload) { try await session.patch(path, ["status": next]) }
  }

  private func setTeams(_ next: [String]) {
    action.membership(session, reload) { try await session.put(path + "/teams", ["teamIds": next]) }
  }

  private func reauthorize(_ rule: String) {
    let place = team == nil ? OrgAutomaticMembership.base : OrgAutomaticMembership.teamBase
    action.membership(session, reload) {
      try await session.post(place + "/rules/" + orgQuery(rule) + "/reauthorize" + teamQuery)
    }
  }
}

/// The DNS record that proves a domain is theirs.
private struct OrgDomainRecord: View {
  let session: AdminSession
  @ObservedObject var action: OrgAction
  let domain: ChatValue
  let path: String
  let reload: () -> Void

  var body: some View {
    let outcome = domain["lastCheckOutcome"].text
    let detail = domain["lastCheckDetail"].text
    OrgNote(adminText("settings.automaticMembership.dnsInstructions"))
    if !domain["recordName"].text.isEmpty {
      OrgCode(label: adminText("settings.automaticMembership.name"), value: domain["recordName"].text)
    }
    if !domain["recordValue"].text.isEmpty {
      OrgCode(label: adminText("settings.automaticMembership.value"), value: domain["recordValue"].text)
    }
    if domain["status"].text == "pending", !domain["firstSeenAt"].text.isEmpty {
      OrgNote(adminText("settings.automaticMembership.foundOnce"))
    }
    if !outcome.isEmpty, outcome != "match", !detail.isEmpty { OrgNote(detail, tone: .warning) }
    OrgButton(title: adminText("settings.automaticMembership.checkDns"), primary: true, disabled: action.busy) {
      action.membership(session, reload) { try await session.post(path + "/verify") }
    }
    OrgButton(title: adminText("settings.automaticMembership.issueRecord"), disabled: action.busy) {
      action.membership(session, reload) { try await session.post(path + "/rotate-challenge") }
    }
  }
}
