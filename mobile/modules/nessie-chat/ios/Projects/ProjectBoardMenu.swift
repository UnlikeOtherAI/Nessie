import NessieUI
import OSLog
import SwiftUI

/// What the web's board menu holds beyond filters and settings: the connected boards' freshness and
/// sync, archiving finished work, the project's people and a new board.
struct ProjectBoardMenu: View {
  let api: ChatAPI
  let projectID: String
  let boardID: String
  let memberCount: Int
  let columns: [ChatValue]
  let sources: [ChatValue]
  let canAdminister: Bool
  let navigate: (String) -> Void
  @Binding var toast: NessieToast?
  let reload: () -> Void

  @State private var busy = false

  var body: some View { NessieMoreButton(items: items) }

  private var items: [NessieMenuItem] {
    var items = sources.map(syncItem)
    if canAdminister, columns.contains(where: { $0["category"].text == "done" }) {
      items.append(NessieMenuItem(
        id: "archive-done", projectsText("board.archiveAllDone"), icon: .archive, disabled: busy
      ) { Task { await archiveDone(olderThanDays: nil) } })
      items.append(NessieMenuItem(
        id: "archive-week", projectsText("board.archiveOlderThanWeek"), icon: .clock, disabled: busy
      ) { Task { await archiveDone(olderThanDays: 7) } })
    }
    items.append(NessieMenuItem(
      id: "members", projectsText("boardView.members", ["count": String(memberCount)]), icon: .users
    ) { navigate(ProjectsRoute.project(projectID, tab: "settings") + "?section=people") })
    if canAdminister {
      items.append(NessieMenuItem(id: "new-board", projectsText("boardView.newBoard"), icon: .plus) {
        navigate(ProjectsRoute.project(projectID, tab: "settings") + "?section=boards&create=board")
      })
    }
    return items
  }

  /// One connected board: how fresh it is, and Sync, or the page that repairs it.
  private func syncItem(_ source: ChatValue) -> NessieMenuItem {
    let name = source["name"].text
    let health = source["healthState"].text
    let syncing = BoardSourcesTab.isSyncing(source)
    let action = syncing ? projectsText("boardView.syncing")
      : sources.count == 1 ? projectsText("boardView.sync")
      : projectsText("boardView.syncNamed", ["name": name])
    let fresh = health == "active" ? freshness(source["lastSyncCompletedAt"].text)
      : projectsText("sourceHealth.remedy." + health)
    let title = canAdminister ? action + " · " + fresh : name + " · " + fresh
    return NessieMenuItem(
      id: "source-" + source.id, title, icon: .refresh, disabled: !canAdminister || syncing || busy
    ) {
      if health == "active" {
        Task { await sync(source) }
      } else {
        navigate(ProjectsRoute.boardSettings(projectID, boardID, tab: "sources")
          + "&source=" + ClientsLink.segment(source.id))
      }
    }
  }

  private func freshness(_ raw: String) -> String {
    guard let date = chatDate(raw) else { return projectsText("sourceHealth.notSynced") }
    let relative = RelativeDateTimeFormatter().localizedString(for: date, relativeTo: Date())
    return projectsText("sourceHealth.syncedRelative", ["time": relative])
  }

  @MainActor private func sync(_ source: ChatValue) async {
    let owner = source["projectId"].text.isEmpty ? projectID : source["projectId"].text
    await change(projectsText("boardView.syncFailedNamed", ["name": source["name"].text])) {
      _ = try await api.get(
        "/api/v1/tasks/projects/" + ClientsLink.segment(owner) + "/sources/"
          + ClientsLink.segment(source.id) + "/sync", "POST", [:])
    }
  }

  @MainActor private func archiveDone(olderThanDays: Int?) async {
    await change(projectsText("board.archiveCompleted")) {
      _ = try await api.get("/api/v1/tasks/archive-done", "POST", [
        "projectId": projectID, "boardId": boardID,
        "olderThanDays": olderThanDays.map { $0 as Any } ?? NSNull()
      ])
    }
  }

  @MainActor private func change(_ failure: String, _ work: () async throws -> Void) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      try await work()
      reload()
    } catch {
      ProjectWriter.log.notice("A board menu change failed: \(error.localizedDescription, privacy: .public)")
      toast = NessieToast(failure)
    }
  }
}

/// The board's connected sources. Unread, the menu has no sync rows; the board itself still shows.
func projectsBoardSources(api: ChatAPI, projectID: String, boardID: String) async -> [ChatValue] {
  do {
    return try await api.get(
      "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/sources?boardId="
        + ClientsLink.segment(boardID), forceNetwork: true
    ).items
  } catch {
    ProjectWriter.log.notice("Board sources were not read: \(error.localizedDescription, privacy: .public)")
    return []
  }
}
