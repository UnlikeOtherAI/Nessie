import Foundation

/// Builds the `TeamPickerSnapshot` JSON consumed by `NessieChatSurfaceView(owner: "team-picker")`
/// and handles row presses (team switches, cross-account switches, invitations, add team).
@MainActor
public final class TeamListController {
  public struct Row {
    public let key: String
    public let team: ReachableTeam
    public let account: SignedInAccount?
  }

  public var onSnapshotChange: ((String?) -> Void)?

  private let config: AppConfig
  private let store: SessionStore
  private let entrance: EntranceCoordinator
  private let copy: CopyStore
  private var owner = ""
  private var revision = 0
  private var accounts: [SignedInAccount] = []
  private var loading = false
  private var busyRow: String?
  private var errorMessage: String?
  private var addProviderID: String?
  private var isOpen = false
  private var teamPictureForRow: ((ReachableTeam, Bool) -> String?)?

  public init(
    config: AppConfig, store: SessionStore, entrance: EntranceCoordinator, copy: CopyStore,
    teamPicture: @escaping (ReachableTeam, Bool) -> String?
  ) {
    self.config = config
    self.store = store
    self.entrance = entrance
    self.copy = copy
    self.teamPictureForRow = teamPicture
  }

  public func open() {
    guard store.session != nil else { return }
    owner = "team-picker-\(UUID().uuidString.prefix(8))"
    revision = 0
    busyRow = nil
    errorMessage = nil
    loading = true
    isOpen = true
    publish()
    Task { [weak self] in await self?.load() }
  }

  public func close() {
    guard isOpen else { return }
    isOpen = false
    busyRow = nil
    errorMessage = nil
    onSnapshotChange?(nil)
  }

  public func press(
    id: String, revision pressedRevision: Int?, onSwitchTeam: @escaping (TeamChoice) async -> SessionOutcome
  ) {
    guard isOpen, let session = store.session, busyRow == nil else { return }
    if id == "close" { close(); return }
    if let pressedRevision, pressedRevision != revision { return }
    if id == "add" {
      close()
      if session.me.providerType == "uoa" {
        entrance.openCreate()
      } else if let providerID = addProviderID {
        let intent = SignInIntent.signIn(organizationID: nil, teamID: nil, chooseAccount: false)
        Task { await entrance.flow.start(providerID: providerID, intent: intent) }
      }
      return
    }
    if let row = currentRows().first(where: { $0.key == id }) {
      run(busy: id) { [weak self] in
        guard let self else { return }
        if let account = row.account {
          let outcome = await self.store.switchAccount(slot: account.slot)
          guard case .signedIn = outcome else {
            let label = account.displayName ?? account.email
            self.errorMessage = self.copy.signIn("teams.switchAccountFailed", ["email": label])
            return
          }
        }
        if row.team.active {
          self.close()
        } else if (await onSwitchTeam(row.team.choice)).isSignedIn {
          self.close()
        }
      }
      return
    }
    let invites = EntranceCoordinator.invitations(from: session.me, scope: config.teamInterface)
    guard let invite = invites.first(where: { id.hasSuffix("invite/\($0.inviteID)") }) else { return }
    if id == "decline/invite/\(invite.inviteID)" {
      run(busy: "invite/\(invite.inviteID)", fallback: copy.signIn("invitations.declineFailed")) { [weak self] in
        try await self?.entrance.decline(invitation: invite)
      }
    } else if id == "invite/\(invite.inviteID)" {
      run(busy: id, fallback: copy.signIn("invitations.acceptFailed")) { [weak self] in
        try await self?.entrance.accept(invitation: invite)
        self?.close()
      }
    }
  }

  private func load() async {
    async let meTask: Void = store.refreshMe()
    async let accountsTask = store.accounts()
    async let providersTask = entrance.flow.loadProviders()
    _ = await meTask
    let loadedAccounts = await accountsTask
    let loadedProviders = await providersTask
    guard isOpen else { return }
    accounts = loadedAccounts
    if case .success(let opts) = loadedProviders {
      addProviderID = opts.providers.first?.providerID
    }
    loading = false
    publish()
  }

  private func run(busy: String, fallback: String? = nil, work: @escaping () async throws -> Void) {
    busyRow = busy
    errorMessage = nil
    publish()
    Task { [weak self] in
      defer {
        self?.busyRow = nil
        if self?.isOpen == true { self?.publish() }
      }
      do {
        try await work()
      } catch {
        if !(error is SessionEndedError) {
          self?.errorMessage = fallback ?? self?.copy.signIn("entry.unavailable")
        }
      }
    }
  }

  private func currentRows() -> [Row] {
    guard let me = store.session?.me else { return [] }
    let scope = config.teamInterface
    let own = TeamDirectory.reachableTeams(from: me, scope: scope).map {
      Row(key: "current:\($0.id)", team: $0, account: nil)
    }
    var seen: Set<String> = [me.userID]
    var others: [Row] = []
    for account in accounts where seen.insert(account.userID).inserted {
      for team in TeamDirectory.reachableTeams(from: account.me, scope: scope) {
        others.append(Row(key: "\(account.userID):\(team.id)", team: team, account: account))
      }
    }
    return own.filter(\.team.active) + own.filter { !$0.team.active } + others
  }

  private func publish() {
    guard isOpen, let session = store.session else {
      onSnapshotChange?(nil)
      return
    }
    revision += 1
    let rows: [[String: Any]] = currentRows().map { row in
      let selected = row.team.active && row.account == nil
      var dict: [String: Any] = [
        "id": row.key,
        "title": row.team.label ?? copy.signIn("teams.team"),
        "selected": selected,
        "busy": row.key == busyRow,
      ]
      if row.team.organizationWide { dict["organizationMarker"] = copy.signIn("teams.organisationWide") }
      let parts = [row.team.organization?.trimmingCharacters(in: .whitespacesAndNewlines), row.account?.email]
        .compactMap { $0 }.filter { !$0.isEmpty }
      if !parts.isEmpty { dict["detail"] = parts.joined(separator: " · ") }
      if let pic = teamPictureForRow?(row.team, selected), !pic.isEmpty { dict["image"] = pic }
      return dict
    }
    let pending = EntranceCoordinator.invitations(from: session.me, scope: config.teamInterface)
    let invites: [[String: Any]] = pending.map { inv in
      let id = "invite/\(inv.inviteID)"
      var dict: [String: Any] = ["id": id, "title": inv.label, "selected": false, "busy": id == busyRow]
      if let by = inv.invitedBy, !by.isEmpty {
        dict["detail"] = copy.signIn("invitations.invitedBy", ["name": by])
      }
      return dict
    }
    var model: [String: Any] = [
      "title": copy.signIn("teams.title"),
      "closeLabel": copy.signIn("teams.close"),
      "emptyLabel": copy.signIn("teams.empty"),
      "loading": loading,
      "teams": rows,
      "invitationsTitle": copy.signIn("invitations.title"),
      "acceptLabel": copy.signIn("invitations.accept"),
      "declineLabel": copy.signIn("invitations.decline"),
      "acceptingLabel": copy.signIn("invitations.accepting"),
      "invitations": invites,
      "busy": busyRow != nil,
    ]
    if !config.isFamily, addProviderID != nil { model["addLabel"] = copy.signIn("teams.create") }
    if let err = errorMessage { model["error"] = err }
    onSnapshotChange?(JSONStringify.object(["owner": owner, "revision": revision, "model": model]))
  }
}

private extension SessionOutcome {
  var isSignedIn: Bool {
    if case .signedIn = self { return true }
    return false
  }
}
