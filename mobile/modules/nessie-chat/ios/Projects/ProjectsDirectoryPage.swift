import NessieUI
import SwiftUI

/// `/projects/directory` — Every project in the organisation plus received shared boards.
struct ProjectsDirectoryPage: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var receivedBoards: [ChatValue] = []
  @State private var receivedFailed = false
  @State private var query = ""
  @State private var nextCursor: String?
  @State private var paging: NessiePagingState = .finished
  @State private var revision = 0

  private func filtered(_ items: [ChatValue]) -> [ChatValue] {
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !term.isEmpty else { return items }
    return items.filter {
      $0["name"].text.localizedCaseInsensitiveContains(term)
        || $0["description"].text.localizedCaseInsensitiveContains(term)
    }
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: loadFirst) {
      NessiePageHeader(projectsText("directory.title"), subtitle: projectsText("directory.subtitle"))
      NessieSearchField(text: $query, placeholder: projectsText("search.title"))
        .nessiePageMargin()

      if receivedFailed {
        NessieNotice(projectsText("boardSharing.unavailable"), tone: .danger).nessiePageMargin()
      } else if !receivedBoards.isEmpty {
        NessieSection(projectsText("boardSharing.received")) {
          ForEach(receivedBoards, id: \.id) { board in
            let access = board["access"].text
            ProjectSharedRow(
              title: projectsBoardName(board),
              subtitle: board["projectName"].text.isEmpty ? nil : board["projectName"].text,
              leading: .icon(.columns, tone: .info),
              accessory: .pill(projectsShareAccessLabel(access), tone: access == "edit" ? .info : .neutral),
              teams: board["sourceTeam"] == .null ? [] : [board["sourceTeam"]],
              direction: .from
            ) { navigate(ProjectsRoute.sharedBoard(board.id)) }
          }
        }
      }

      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { entries in
        let shown = filtered(entries)
        if shown.isEmpty {
          NessieEmptyState(projectsText("directory.empty"), icon: .folder)
        } else {
          NessieSection(projectsText("directory.listLabel")) {
            ForEach(shown, id: \.id) { entry in
              directoryRow(entry)
            }
          }
          NessieLoadMore(paging) { Task { await loadMore() } }
        }
      })
    }
    .navigationTitle(projectsText("directory.title"))
    .task(id: revision) { await loadFirst() }
  }

  private func directoryRow(_ entry: ChatValue) -> some View {
    let visibility = entry["visibility"].text
    let access = entry["access"].text
    let canOpen = visibility == "public" || access == "full" || access.isEmpty
    let badgeText: String = {
      if access == "full" {
        return entry["viewerIsMember"].yes
          ? projectsText("directory.member") : projectsText("directory.adminAccess")
      }
      return visibility == "protected"
        ? projectsText("directory.protected") : projectsText("directory.notMember")
    }()
    let members = entry["members"].items
    let nobody = members.isEmpty ? projectsText("directory.noMembers") : ""
    let subtitle = projectsDetails(entry["description"].text, nobody)
    return VStack(alignment: .leading, spacing: 0) {
      ProjectSharedRow(
        title: entry["name"].text,
        subtitle: subtitle,
        leading: .icon(visibility == "protected" ? .lock : .folder, tone: canOpen ? .accent : .neutral),
        accessory: .pill(badgeText, tone: access == "full" ? .success : .neutral),
        isEmphasized: canOpen,
        teams: entry["project"]["sharedTeams"].items,
        action: canOpen ? { navigate(ProjectsRoute.project(entry.id)) } : nil
      )
      if !members.isEmpty { memberStrip(members) }
    }
  }

  /// Who is in the project, each with their picture, as on the web.
  private func memberStrip(_ members: [ChatValue]) -> some View {
    ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: NessieSpace.s12) {
        ForEach(members, id: \.self) { member in
          HStack(spacing: NessieSpace.s4) {
            WorkPersonAvatar(api: api, name: member["displayName"].text, userID: member["userId"].text, size: .xs)
            Text(member["displayName"].text).nessieText(.caption, .inkSubtle)
          }
        }
      }
      .padding(.horizontal, NessieSpace.s16).padding(.bottom, NessieSpace.s8)
    }
  }

  @MainActor private func loadFirst() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      async let dirEnvelope = api.page("/api/v1/tasks/projects/directory?limit=40", forceNetwork: true)
      async let sharedReq = try? api.get("/api/v1/tasks/shared-boards", forceNetwork: true)
      let env = try await dirEnvelope
      let shared = await sharedReq
      guard !Task.isCancelled, api.isActive else { return }
      receivedBoards = shared?.items ?? []
      receivedFailed = shared == nil
      let items = env["data"].items
      let cursor = env["meta"]["nextCursor"].text
      nextCursor = cursor.isEmpty ? nil : cursor
      paging = nextCursor == nil ? .finished : .more
      phase = .loaded(items)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("directory.error"))
    }
  }

  private func loadMore() async {
    guard let cursor = nextCursor, case .loaded(let existing) = phase else { return }
    paging = .loading
    do {
      let encoded = ClientsLink.segment(cursor)
      let env = try await api.page("/api/v1/tasks/projects/directory?limit=40&cursor=" + encoded, forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      let more = env["data"].items
      let next = env["meta"]["nextCursor"].text
      nextCursor = next.isEmpty ? nil : next
      paging = nextCursor == nil ? .finished : .more
      var seen = Set(existing.map(\.id))
      let merged = existing + more.filter { seen.insert($0.id).inserted }
      phase = .loaded(merged)
    } catch {
      paging = .failed(projectsText("directory.error"))
    }
  }
}
