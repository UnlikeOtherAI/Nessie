import NessieUI
import SwiftUI

/// `/family/helpers` — the helpers the family has and, for a grown-up, the shelf to add more from
/// (`admin/src/family/helpers/FamilyHelpersPage.tsx`). A child gets no shelf.
struct FamilyHelpersPage: View {
  let screen: FamilyScreen

  private enum Tab: Hashable { case mine, add }

  private struct Loaded {
    let viewer: FamilyViewer
    let helpers: [FamilyHelper]
    let recruits: [ChatValue]
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var tab: Tab
  @State private var revision = 0
  @State private var added: String?

  init(screen: FamilyScreen) {
    self.screen = screen
    _tab = State(initialValue: screen.route.queryValue("tab") == "add" ? .add : .mine)
  }

  private var api: ChatAPI { screen.api }

  @Environment(\.horizontalSizeClass) private var sizeClass

  var body: some View {
    NessieScreen(
      surface: .grouped, width: sizeClass == .regular ? .full : .readable,
      onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .cards, retry: { revision += 1 }, content: { content($0) })
    })
    .navigationTitle(familyHomeText("helpers.title"))
    .task(id: revision) { await load() }
    .modifier(ClientsInboxLive(api: api, key: "family-helpers", interval: 120, events: ["directory.updated"]) {
      await load()
    })
  }

  @ViewBuilder private func content(_ loaded: Loaded) -> some View {
    let grownUp = !loaded.viewer.supervised
    if grownUp {
      Text(familyHomeCount("helpers.subtitle", loaded.helpers.count + 1))
        .nessieText(.label, .inkMuted)
        .nessiePageMargin()
      NessieSegmentedControl(
        familyHomeText("helpers.tabs.label"), selection: $tab,
        options: [
          NessieOption(Tab.mine, familyHomeText("helpers.tabs.mine")),
          NessieOption(Tab.add, familyHomeText("helpers.tabs.add")),
        ]
      )
      .nessiePageMargin()
    }
    if let added { NessieNotice(added, tone: .success).nessiePageMargin() }
    if grownUp && tab == .add {
      FamilyHelperShelf(screen: screen, recruits: loaded.recruits) { message in
        added = message
        tab = .mine
        revision += 1
      }
    } else {
      FamilyCardGrid {
        FamilyNessieCard(screen: screen)
        ForEach(loaded.helpers) { helper in
          FamilyHelperCard(screen: screen, helper: helper, parent: loaded.viewer.parent) { revision += 1 }
        }
      }
    }
  }

  @MainActor private func load() async {
    do {
      async let viewer = FamilyViewer.load(api)
      async let agents = api.get("/api/v1/agents", forceNetwork: true)
      async let recruits = api.get("/api/v1/agents/recruits", forceNetwork: true)
      let shelf = try await recruits["recruits"].items
      let next = Loaded(
        viewer: try await viewer, helpers: FamilyHelper.all(agents: try await agents.items, recruits: shelf),
        recruits: shelf)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(next)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, (error as? ChatFailure)?.refusedDefinitively != true { return }
      phase = .failed(familyHomeText("helpers.error"))
    }
  }
}
