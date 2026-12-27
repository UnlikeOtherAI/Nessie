import Foundation
import UIKit

public struct PendingInvitation: Identifiable, Equatable, Sendable {
  public var id: String { inviteID }
  public let inviteID: String
  public let organizationID: String
  public let teamID: String
  public let teamName: String
  public let organizationName: String?
  public let invitedBy: String?
  public let teamInterface: String

  public var label: String {
    if let org = organizationName, !org.isEmpty, org != teamName {
      return "\(teamName) · \(org)"
    }
    return teamName
  }
}

public enum EntryViewState: Equatable {
  case addAccount
  case create
  case opening(name: String?, home: Bool, failed: Bool)
  case homeless
  case bootstrap(token: String)
  case code
  case browser(ssoIntent: String)
}

public struct CreateTeamDraft {
  public enum Kind: String { case organisation, team, family }
  public let kind: Kind
  public let name: String
  public let slug: String?
  public let billingRegion: String?
}

/// Manages everything between sign-in and an active team for this app variant: add-account,
/// one-off code, bootstrap, create team/family, invitations, team switching overlay, and reauthorise.
@MainActor
public final class EntranceCoordinator: ObservableObject {
  @Published public private(set) var view: EntryViewState?

  public let flow: SignInFlow
  public var onNotice: ((String) -> Void)?
  public var onOpenLink: ((String) -> Void)?
  public var onSwitchTeam: ((TeamChoice, String?) async -> SessionOutcome)?

  private let config: AppConfig
  private let store: SessionStore
  private let copy: CopyStore
  private var invited: (orgID: String, teamID: String, address: String?)?
  private var soughtKey: String?
  private var activeVisitID: UUID?
  private var lastVisit: (choice: TeamChoice, name: String?, address: String?, home: Bool)?
  private var proofContinuation: ((SignedInSession?) -> Void)?
  private var sessionEndedByServer = false

  public init(config: AppConfig, store: SessionStore, copy: CopyStore) {
    self.config = config
    self.store = store
    self.copy = copy
    self.flow = SignInFlow(config: config, store: store)
    flow.onArrived = { [weak self] intent, session in
      self?.handleArrived(intent: intent, session: session)
    }
    flow.onFailed = { [weak self] problem in
      self?.handleFlowFailure(problem)
    }
  }

  public func handleSessionChange(_ change: SessionStore.Change) {
    if case .signedOut = change.next {
      sessionEndedByServer = change.previous.session != nil
    }
    if change.next.session != nil {
      sessionBegan()
    }
  }

  public func currentSignInIntent() -> SignInIntent {
    if let invited {
      return .signIn(organizationID: invited.orgID, teamID: invited.teamID, chooseAccount: false)
    }
    return .signIn(organizationID: nil, teamID: nil, chooseAccount: false)
  }

  public func openAddAccount() {
    flow.clearProblem()
    view = .addAccount
  }

  public func openCode() {
    flow.clearProblem()
    view = .code
  }

  public func openCreate() {
    view = .create
  }

  public func close() {
    flow.clearProblem()
    activeVisitID = nil
    lastVisit = nil
    if store.session != nil { settleHome() } else { view = nil }
  }

  public func retryOpening() {
    guard let last = lastVisit else { return }
    Task { await openTeam(choice: last.choice, name: last.name, address: last.address, home: last.home) }
  }

  public func enterAddress(_ address: String) -> Bool {
    let path = ScreenBarRoutes.normalizePathname(address)
    let items = ScreenBarRoutes.queryItems(ScreenBarRoutes.queryOf(address))
    if path == "/bootstrap" {
      if store.session == nil {
        let token = items.first(where: { $0.name == "token" })?.value ?? ""
        view = .bootstrap(token: token)
      }
      return true
    }
    guard path == "/login" else { return false }
    if items.first(where: { $0.name == "intent" })?.value == "add-account", store.session != nil {
      openAddAccount()
      return true
    }
    if let sso = items.first(where: { $0.name == "sso_intent" })?.value {
      if !sso.isEmpty && sso.count <= 256 {
        view = .browser(ssoIntent: sso)
      } else {
        onNotice?(copy.signIn("entry.brokenLink"))
      }
      return true
    }
    if let org = items.first(where: { $0.name == "organizationId" || $0.name == "orgId" })?.value,
       let team = items.first(where: { $0.name == "teamId" })?.value, !org.isEmpty, !team.isEmpty {
      let route = items.first(where: { $0.name == "redirect" || $0.name == "route" })?.value
      followInvitation(orgID: org, teamID: team, address: route)
      return true
    }
    return true
  }

  public func openTeam(choice: TeamChoice, name: String?, address: String?, home: Bool) async {
    let visitID = UUID()
    activeVisitID = visitID
    lastVisit = (choice, name, address, home)
    view = .opening(name: name, home: home, failed: false)

    let alreadyOpen = store.session.map {
      TeamDirectory.reachableTeams(from: $0.me, scope: config.teamInterface)
        .contains(where: { $0.active && $0.choice == choice })
    } ?? false

    if !alreadyOpen {
      let outcome: SessionOutcome
      if let switcher = onSwitchTeam {
        outcome = await switcher(choice, address)
      } else {
        outcome = await store.switchTeam(choice)
      }
      guard case .signedIn = outcome else {
        if activeVisitID == visitID { view = .opening(name: name, home: home, failed: true) }
        return
      }
    }
    guard let session = store.session, activeVisitID == visitID else { return }
    if session.me.teamInterface != config.teamInterface {
      onNotice?(copy.signIn("entry.unavailable"))
      if home {
        view = .opening(name: name, home: true, failed: true)
      } else {
        activeVisitID = nil
        settleHome()
      }
      return
    }
    activeVisitID = nil
    lastVisit = nil
    view = nil
    if let address, !address.isEmpty { onOpenLink?(address) }
  }

  public func accept(invitation: PendingInvitation) async throws {
    let body: [String: Any] = ["inviteId": invitation.inviteID, "organizationId": invitation.organizationID]
    _ = try await store.http.readData("/api/v1/identity/invitations/accept", method: "POST", body: body)
    await store.refreshMe()
    await openTeam(
      choice: .uoa(organizationID: invitation.organizationID, teamID: invitation.teamID),
      name: invitation.teamName,
      address: config.isFamily ? "/family/setup" : nil,
      home: false
    )
  }

  public func decline(invitation: PendingInvitation) async throws {
    let body: [String: Any] = ["inviteId": invitation.inviteID, "organizationId": invitation.organizationID]
    _ = try await store.http.readData("/api/v1/identity/invitations/decline", method: "POST", body: body)
    await store.refreshMe()
  }

  public func createTeam(draft: CreateTeamDraft) async throws {
    let trimmed = draft.name.trimmingCharacters(in: .whitespacesAndNewlines)
    var body: [String: Any] = ["kind": draft.kind.rawValue, "name": trimmed]
    if let slug = draft.slug, !slug.isEmpty { body["slug"] = slug }
    if let region = draft.billingRegion, !region.isEmpty { body["billingRegion"] = region }
    let data = try await store.http.readData("/api/v1/identity/teams", method: "POST", body: body)
    let orgID = data["organizationId"].text
    let teamID = data["teamId"].text
    guard !orgID.isEmpty, !teamID.isEmpty else { throw URLError(.cannotParseResponse) }
    let landing = draft.kind == .family ? "/family/setup" : "/channels"
    await openTeam(
      choice: .uoa(organizationID: orgID, teamID: teamID),
      name: draft.name, address: landing, home: false
    )
  }

  public func continueInBrowser() async -> SignInProblem? {
    guard case .browser(let ssoIntent) = view else { return nil }
    let path = "/api/auth/sso-browser-entry?sso_intent=\(ScreenBarRoutes.encodePathSegment(ssoIntent))"
    do {
      let (json, response) = try await store.http.readPublic(path)
      guard (200...299).contains(response.statusCode),
            let urlStr = json["data"]["url"].stringValue, let url = URL(string: urlStr) else {
        return SignInProblem(reason: "failed")
      }
      await UIApplication.shared.open(url)
      close()
      return nil
    } catch {
      return SignInProblem(reason: "offline")
    }
  }

  public func reauthorise(choice: TeamChoice, address: String?) async -> SessionOutcome? {
    guard let session = store.session, case .uoa(let orgID, let teamID) = choice, flow.busyProvider == nil else {
      return nil
    }
    let received: SignedInSession? = await withCheckedContinuation { continuation in
      var settled = false
      proofContinuation = { signed in
        guard !settled else { return }
        settled = true
        continuation.resume(returning: signed)
      }
      Task {
        await flow.start(
          providerID: session.me.providerID,
          intent: .team(organizationID: orgID, teamID: teamID, userID: session.me.userID, address: address)
        )
        if !settled {
          settled = true
          proofContinuation = nil
          continuation.resume(returning: nil)
        }
      }
    }
    return received.map(SessionOutcome.signedIn)
  }

  public func signedOutReason(for state: SessionState) -> String? {
    switch state {
    case .reauthorise(let code, _, _):
      return SignInFlow.problemText(SignInProblem(reason: SignInFlow.reason(forCode: code)), copy: copy)
    case .refused(let code):
      let reason = SignInFlow.reason(forCode: code)
      if reason == "failed" { return copy.nav("session.refused") }
      return SignInFlow.problemText(SignInProblem(reason: reason), copy: copy)
    case .signedOut(let code):
      if let code, !code.isEmpty {
        return SignInFlow.problemText(SignInProblem(reason: SignInFlow.reason(forCode: code)), copy: copy)
      }
      return sessionEndedByServer ? copy.signIn("signIn.ended") : nil
    default:
      return nil
    }
  }

  public static func invitations(from me: MeResponse, scope: String) -> [PendingInvitation] {
    me.pendingInvitations.compactMap { row in
      let inviteID = row["inviteId"].text
      let orgID = row["organizationId"].text
      let teamID = row["teamId"].text
      let iface = row["interface"].text == "family" ? "family" : "work"
      guard !inviteID.isEmpty, !orgID.isEmpty, !teamID.isEmpty, iface == scope else { return nil }
      return PendingInvitation(
        inviteID: inviteID,
        organizationID: orgID,
        teamID: teamID,
        teamName: row["teamName"].text,
        organizationName: row["organizationName"].stringValue,
        invitedBy: row["invitedBy"].stringValue,
        teamInterface: iface
      )
    }
  }

}

extension EntranceCoordinator {
  private func sessionBegan() {
    flow.clearProblem()
    if let pending = invited {
      invited = nil
      followInvitation(orgID: pending.orgID, teamID: pending.teamID, address: pending.address)
      return
    }
    if case .browser = view { return }
    settleHome()
  }

  private func settleHome() {
    guard let session = store.session else { return }
    if session.me.teamInterface == config.teamInterface {
      soughtKey = nil
      view = nil
      return
    }
    let teams = TeamDirectory.reachableTeams(from: session.me, scope: config.teamInterface)
    guard let first = teams.first else {
      view = .homeless
      return
    }
    let sought = "\(session.me.userID):\(first.id)"
    if soughtKey != sought {
      soughtKey = sought
      Task { await openTeam(choice: first.choice, name: first.label, address: nil, home: true) }
    } else {
      lastVisit = (first.choice, first.label, nil, true)
      view = .opening(name: first.label, home: true, failed: true)
    }
  }

  private func followInvitation(orgID: String, teamID: String, address: String?) {
    guard let session = store.session else {
      invited = (orgID, teamID, address)
      return
    }
    let scope = config.teamInterface
    let known = TeamDirectory.reachableTeams(from: session.me, scope: scope)
      .first(where: { $0.choice.organizationID == orgID && $0.choice.teamID == teamID })
    let otherScope = scope == "family" ? "work" : "family"
    let elsewhere = TeamDirectory.reachableTeams(from: session.me, scope: otherScope)
      .contains(where: { $0.choice.organizationID == orgID && $0.choice.teamID == teamID })
    if known == nil && elsewhere {
      settleHome()
      onNotice?(copy.signIn("entry.unavailable"))
      return
    }
    let choice = known?.choice ?? .uoa(organizationID: orgID, teamID: teamID)
    let targetAddr = address ?? (config.isFamily ? "/family/setup" : nil)
    Task { await openTeam(choice: choice, name: known?.label, address: targetAddr, home: false) }
  }

  private func handleArrived(intent: SignInIntent, session: SignedInSession) {
    if case .team(_, _, _, let address) = intent {
      if let proof = proofContinuation {
        proofContinuation = nil
        proof(session)
      } else if let address, !address.isEmpty {
        onOpenLink?(address)
      }
    } else if case .addAccount = view {
      settleHome()
    }
  }

  private func handleFlowFailure(_ problem: SignInProblem) {
    if store.session == nil { return }
    if case .addAccount = view { return }
    if problem.reason != "cancelled" && problem.reason != "expired" {
      onNotice?(SignInFlow.problemText(problem, copy: copy))
    }
  }
}
