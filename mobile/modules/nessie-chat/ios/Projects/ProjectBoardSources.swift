import NessieUI
import OSLog
import SwiftUI

/// What the four tools are called, whatever the language.
func projectsProviderName(_ provider: String) -> String {
  ["jira": "Jira", "linear": "Linear", "trello": "Trello", "github": "GitHub"][provider] ?? provider
}

/// Board settings › Sources: Jira, Linear, Trello and GitHub work mirrored onto this board.
struct BoardSourcesTab: View {
  @ObservedObject var store: BoardSettingsStore
  let loaded: BoardSettingsStore.Loaded
  let provider: String

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var selected: IdentifiableID?
  @State private var connecting = false
  @State private var adopted = false
  let initialSource: String

  var body: some View {
    NessieLoadState(phase, skeleton: .list, retry: { Task { await read() } }, content: { sources in
      list(sources)
    })
    .task(id: store.revision) { await watch() }
  }

  @ViewBuilder private func list(_ sources: [ChatValue]) -> some View {
    NessieSection(
      projectsText("projectSettings.sectionLabels.sources"), footer: projectsText("sourceSettings.description")
    ) {
      ForEach(sources, id: \.id) { source in
        NessieListRow(
          projectsProviderName(source["provider"].text) + " · " + source["name"].text,
          subtitle: Self.summary(source), leading: .dot(Self.tone(source["healthState"].text)),
          accessory: .chevron
        ) { selected = IdentifiableID(id: source.id) }
      }
      if sources.isEmpty {
        NessieEmptyState(
          projectsText("sourceSettings.noneTitle"), message: projectsText("sourceSettings.noneBody"), icon: .link)
      }
    }
    .nessieSheet(
      sources.first { $0.id == selected?.id }.map { projectsProviderName($0["provider"].text) } ?? "",
      isPresented: Binding(get: { selected != nil }, set: { if !$0 { selected = nil } }), size: .large
    ) {
      if let source = sources.first(where: { $0.id == selected?.id }) {
        ProjectSourceDetail(store: store, source: source, canModify: loaded.canModify) { selected = nil }
      }
    }
    if loaded.canModify {
      NessieSection {
        NessieListRow(projectsText("sourceSettings.connectTitle"), leading: .icon(.plus, tone: .accent)) {
          connecting = true
        }
      }
      .nessieSheet(projectsText("sourceSettings.connectTitle"), isPresented: $connecting, size: .large) {
        ProjectSourceConnect(store: store, provider: provider) { sourceID in
          connecting = false
          selected = IdentifiableID(id: sourceID)
        }
      }
    }
  }

  static func tone(_ health: String) -> NessieTone {
    switch health {
    case "active": return .success
    case "paused": return .neutral
    case "misconfigured": return .warning
    default: return .danger
    }
  }

  /// Health, how much it holds and whose account it runs as, and whether it updates by itself.
  static func summary(_ source: ChatValue) -> String {
    let owner = source["connectionOwnerDisplayName"].text
    let updates: String
    if source["webhookActive"].yes {
      updates = projectsText("sourceSettings.liveUpdates")
    } else if source["pollingIntervalMinutes"] == .null {
      updates = projectsText("sourceSettings.manualSync")
    } else {
      updates = projectsText(
        "sourceSettings.checksEvery", ["count": String(source["pollingIntervalMinutes"].count)])
    }
    return projectsDetails(
      projectsText("sourceSettings.health." + source["healthState"].text),
      projectsText("sourceSettings.itemsByOwner", [
        "count": String(source["itemCount"].count),
        "owner": owner.isEmpty ? projectsText("sourceSettings.unknown") : owner
      ]),
      updates,
      source["writeMode"].text == "read_write" ? projectsText("sourceSettings.readWrite") : nil)
  }

  static func isSyncing(_ source: ChatValue) -> Bool {
    guard let started = chatDate(source["lastSyncStartedAt"].text) else { return false }
    guard let completed = chatDate(source["lastSyncCompletedAt"].text) else { return true }
    return started > completed
  }

  /// Reads the sources, and reads again every few seconds while one of them is syncing.
  @MainActor private func watch() async {
    await read()
    while !Task.isCancelled, case .loaded(let sources) = phase, sources.contains(where: Self.isSyncing) {
      do { try await Task.sleep(nanoseconds: 5_000_000_000) } catch { return }
      await read()
    }
  }

  @MainActor private func read() async {
    do {
      let sources = try await store.api.get(
        store.projectPath + "/sources?boardId=" + ClientsLink.segment(store.boardID)
      , forceNetwork: true).items
      guard !Task.isCancelled, store.api.isActive else { return }
      phase = .loaded(sources)
      if !adopted {
        adopted = true
        if sources.contains(where: { $0.id == initialSource }) { selected = IdentifiableID(id: initialSource) }
        connecting = !provider.isEmpty && loaded.canModify
      }
    } catch {
      guard !Task.isCancelled, store.api.isActive else { return }
      ProjectWriter.log.notice("Sources were not read: \(error.localizedDescription, privacy: .public)")
      if case .loading = phase { phase = .failed(projectsText("boardSettings.sourcesError")) }
    }
  }
}
