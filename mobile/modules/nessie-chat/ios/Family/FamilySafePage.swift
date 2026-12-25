import NessieUI
import SwiftUI

/// What the Safe holds in memory while it is on screen. Nothing of it is written to the device.
@MainActor final class FamilySafeStore: ObservableObject {
  let api: ChatAPI
  @Published private(set) var home: NessieLoadPhase<FamilySafeHome> = .loading
  @Published private(set) var logins: NessieLoadPhase<[FamilySafeLogin]> = .loading
  @Published private(set) var files: NessieLoadPhase<FamilySafeFiles> = .loading
  @Published var keepers: NessieLoadPhase<FamilySafeKeeperList> = .loading

  init(api: ChatAPI) { self.api = api }

  var projectID: String? {
    if case .loaded(let value) = home { return value.projectID }
    return nil
  }

  func load(_ tab: FamilySafeTab, force: Bool = false) async {
    home = await next(home, "safe.error") { try await FamilySafeAPI.home(self.api, force: force) }
    guard let projectID else { return }
    switch tab {
    case .logins:
      logins = await next(logins, "safe.logins.error") {
        try await FamilySafeAPI.logins(self.api, projectID: projectID)
      }
    case .documents:
      files = await next(files, "safe.documents.error") {
        try await FamilySafeAPI.files(self.api, projectID: projectID)
      }
    case .people:
      keepers = await next(keepers, "safe.keepers.error") {
        try await FamilySafeAPI.keepers(self.api, projectID: projectID)
      }
    }
  }

  /// A refusal or a removed Safe clears what was drawn; any other failure keeps it.
  private func next<Value>(
    _ current: NessieLoadPhase<Value>, _ failure: String, read: () async throws -> Value
  ) async -> NessieLoadPhase<Value> {
    do {
      let value = try await read()
      return api.isActive ? .loaded(value) : current
    } catch {
      guard !Task.isCancelled, api.isActive else { return current }
      if case .loaded = current, !DocsAPI.withdrawn(error) { return current }
      return .failed(familyHouseText(failure))
    }
  }
}

/// `/family/safe` — logins and important papers, for parents and the grown-ups they let in.
struct FamilySafePage: View {
  let screen: FamilyScreen
  @StateObject private var store: FamilySafeStore
  @Environment(\.scenePhase) private var scenePhase
  @State private var tab: FamilySafeTab
  @State private var revision = 0
  @State private var toast: NessieToast?

  init(screen: FamilyScreen) {
    self.screen = screen
    _store = StateObject(wrappedValue: FamilySafeStore(api: screen.api))
    _tab = State(initialValue: FamilySafeTab(rawValue: screen.route.queryValue("tab") ?? "") ?? .logins)
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await store.load(tab, force: true) }, content: {
      NessieLoadState(store.home, skeleton: .detail, retry: { revision += 1 }, content: { home in
        if let projectID = home.projectID {
          content(home.viewer, projectID)
        } else {
          NessieEmptyState(familyHouseText("safe.closed"), icon: .lock)
        }
      })
    })
    // The app switcher takes its picture while the app is not active: nothing of the Safe is in it.
    .opacity(scenePhase == .active ? 1 : 0)
    .privacySensitive()
    .secretOnScreen()
    .navigationTitle(familyHouseText("safe.title"))
    .nessieToast($toast)
    .task(id: [tab.rawValue, String(revision)]) { await store.load(shown, force: revision > 0) }
  }

  /// Only a parent has the third tab.
  private var shown: FamilySafeTab {
    if case .loaded(let home) = store.home, !home.viewer.parent, tab == .people { return .logins }
    return tab
  }

  @ViewBuilder private func content(_ viewer: FamilyViewer, _ projectID: String) -> some View {
    NessieNotice(familyHouseText(viewer.parent ? "safe.subtitleParent" : "safe.subtitleGrownUp"))
      .nessiePageMargin()
    NessieSegmentedControl(familyHouseText("safe.tabs.label"), selection: $tab, options: options(viewer))
      .nessiePageMargin()
    switch shown {
    case .logins:
      FamilySafeLogins(store: store, projectID: projectID, changed: { revision += 1 }, say: say)
    case .documents:
      FamilySafeDocuments(store: store, changed: { revision += 1 }, say: say)
    case .people:
      FamilySafeKeepers(store: store, projectID: projectID, changed: { revision += 1 })
    }
  }

  private func options(_ viewer: FamilyViewer) -> [NessieOption<FamilySafeTab>] {
    var options = [
      NessieOption(FamilySafeTab.logins, familyHouseText("safe.tabs.logins")),
      NessieOption(FamilySafeTab.documents, familyHouseText("safe.tabs.documents"))
    ]
    if viewer.parent { options.append(NessieOption(.people, familyHouseText("safe.tabs.people"))) }
    return options
  }

  private func say(_ message: String) { toast = NessieToast(message) }
}
