import NessieFamilyUI
import NessieUI
import SwiftUI

/// `/family/safe` — logins and important papers, kept in the parents' own project. Parents
/// always open it; any other grown-up opens it once a parent lets them in; a child never does.
struct FamilySafePage: View {
  let api: ChatAPI
  /// The tab the address asked for (`?tab=documents`).
  let asked: String

  private struct Loaded {
    let viewer: FamilyViewer
    /// The parents' project; nil when this person may not open the Safe.
    let projectID: String?
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var chosenTab: String?

  var body: some View {
    FamilyScreen(familyText("safe.title"), note: note, spacing: FamSpace.pad) {
      switch phase {
      case .loaded(let loaded):
        if let project = loaded.projectID, !loaded.viewer.supervised {
          open(loaded.viewer, project)
        } else {
          FamEmpty(familyText("safe.closed"), icon: .lock).nessiePageMargin()
        }
      default: FamilyLoad(phase: phase, retry: { revision += 1 }, content: { _ in EmptyView() }).nessiePageMargin()
      }
    }
    .task(id: revision) { await load() }
  }

  private var note: String? {
    guard case .loaded(let loaded) = phase, loaded.projectID != nil, !loaded.viewer.supervised else { return nil }
    return familyText(loaded.viewer.parent ? "safe.subtitleParent" : "safe.subtitleGrownUp")
  }

  @ViewBuilder private func open(_ viewer: FamilyViewer, _ project: String) -> some View {
    let tabs = viewer.parent ? ["logins", "documents", "people"] : ["logins", "documents"]
    let tab = Binding(
      get: { chosenTab ?? (tabs.contains(asked) ? asked : "logins") }, set: { chosenTab = $0 })
    NessieSegmentedControl(
      familyText("safe.tabs.label"), selection: tab,
      options: tabs.map { NessieOption($0, familyText("safe.tabs." + $0)) }
    )
    .nessiePageMargin()
    switch tab.wrappedValue {
    case "documents": FamilySafeDocuments(api: api, projectID: project)
    case "people" where viewer.parent: FamilySafeKeepers(api: api, projectID: project)
    default: FamilySafeLogins(api: api, projectID: project, parent: viewer.parent)
    }
  }

  @MainActor private func load() async {
    do {
      async let project = try? FamilySafeAccess.project(api)
      let viewer = try await FamilyViewer.load(api)
      let found = await project
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(viewer: viewer, projectID: found?.id))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("safe.error"))
    }
  }
}

/// Who can open the Safe. Parents always can; a parent lets any other grown-up in, or out again,
/// by making them a member of the parents' project, which is the server's own rule for it.
struct FamilySafeKeepers: View {
  let api: ChatAPI
  let projectID: String

  private struct Loaded {
    let roster: FamilyRoster
    var members: Set<String>
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var busy: Set<String> = []
  @State private var refusal: String?

  private var members: String { "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/members" }

  var body: some View {
    NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { loaded in
      Text(familyText("safe.keepers.intro")).nessieText(.label, .inkMuted).nessiePageMargin()
      if let refusal { FamilyRefusalLine(text: refusal) }
      let signedIn = loaded.roster.members.filter { !$0.userID.isEmpty }
      NessieSection(familyText("safe.keepers.parents")) {
        ForEach(signedIn.filter { $0.role == .parent }) { person in
          NessieListRow(
            person.name, leading: .avatar(person.avatar),
            accessory: .pill(familyText("safe.keepers.always"), tone: .neutral))
        }
      }
      let others = signedIn.filter { $0.role == .grownUp }
      NessieSection(familyText("safe.keepers.grownUps"), footer: familyText("safe.keepers.childrenNote")) {
        if others.isEmpty {
          Text(familyText("safe.keepers.none")).nessieText(.body, .inkMuted).familyCardBlock()
        }
        ForEach(others) { person in
          let allowed = loaded.members.contains(person.userID)
          NessieSwitchRow(
            person.name, detail: familyText(allowed ? "safe.keepers.in" : "safe.keepers.out"),
            isOn: Binding(get: { allowed }, set: { change(person, $0) }), isBusy: busy.contains(person.userID)
          )
          .accessibilityLabel(familyText("safe.keepers.switch", ["name": person.name]))
        }
      }
    })
    .task(id: revision) { await load() }
  }

  private func change(_ person: FamilyMember, _ allowed: Bool) {
    busy.insert(person.userID)
    refusal = nil
    Task { @MainActor in
      defer { busy.remove(person.userID) }
      let done = allowed
        ? (try? await api.page(members, "POST", ["userId": person.userID])) != nil
        : (try? await api.page(members + "/" + ClientsLink.segment(person.userID), "DELETE")) != nil
      guard api.isActive else { return }
      if done, case .loaded(var loaded) = phase {
        if allowed { loaded.members.insert(person.userID) } else { loaded.members.remove(person.userID) }
        phase = .loaded(loaded)
      } else if !done {
        refusal = familyText(
          allowed ? "safe.keepers.addFailed" : "safe.keepers.removeFailed", ["name": person.name])
      }
    }
  }

  @MainActor private func load() async {
    do {
      async let people = FamilyRoster.load(api)
      let inside = try await api.get(members).items.map { $0["userId"].text }
      let roster = try await people
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(roster: roster, members: Set(inside)))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("safe.keepers.error"))
    }
  }
}
