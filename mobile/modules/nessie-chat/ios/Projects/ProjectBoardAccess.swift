import NessieUI
import OSLog
import SwiftUI

/// Who hears that a connected ticket changed remotely. The whole list is saved as it stands when the
/// choice is closed or a person is removed; an agent already on it is kept.
struct BoardWatchersTab: View {
  @ObservedObject var store: BoardSettingsStore
  let loaded: BoardSettingsStore.Loaded

  private struct Read {
    let watchers: [ChatValue]
    let users: [ChatValue]
  }

  @State private var phase: NessieLoadPhase<Read> = .loading
  @State private var choosing = false
  @State private var chosen: Set<String> = []

  private var path: String { store.boardPath + "/watchers" }

  var body: some View {
    if loaded.canModify {
      NessieLoadState(phase, skeleton: .list, retry: { Task { await read() } }, content: { read in list(read) })
        .task(id: store.revision) { await self.read() }
    } else {
      NessieSection(
        projectsText("boardSettings.watchers"), footer: projectsText("boardSettings.watchersPermission")
      ) {
        NessieEmptyState(projectsText("boardSettings.noWatchers"), icon: .eye)
      }
    }
  }

  private func people(_ read: Read) -> [ChatValue] { read.watchers.filter { $0["kind"].text == "user" } }

  @ViewBuilder private func list(_ read: Read) -> some View {
    NessieSection(
      projectsText("boardSettings.watchersTell"),
      footer: projectsText("boardSettings.watchersDescription", ["boardName": projectsBoardName(loaded.board)])
        + " " + projectsText("boardSettings.watchersAgentHint")
    ) {
      ForEach(people(read), id: \.self) { watcher in
        NessieListRow(
          watcher["displayName"].text, leading: .avatar(NessieAvatar(name: watcher["displayName"].text)))
      }
      NessieListRow(projectsText("boardSettings.watchersPlaceholder"), leading: .icon(.plus, tone: .accent)) {
        chosen = Set(people(read).map { $0["recipientId"].text })
        choosing = true
      }
    }
    .nessieSelectSheet(
      projectsText("boardSettings.watchers"), isPresented: $choosing,
      options: read.users.map { NessieOption($0.id, $0.label) }, selection: $chosen,
      emptyTitle: projectsText("boardSettings.noWatchers"))
    .onChange(of: choosing) { _, open in
      guard !open, chosen != Set(people(read).map { $0["recipientId"].text }) else { return }
      Task { await save(read) }
    }
  }

  private func save(_ read: Read) async {
    let agents = read.watchers.filter { $0["kind"].text != "user" }
      .map { ["kind": $0["kind"].text, "id": $0["recipientId"].text] }
    let watchers = agents + chosen.sorted().map { ["kind": "user", "id": $0] }
    await store.change(projectsText("boardSettings.watchersSaveError")) {
      _ = try await store.api.get(path, "PUT", ["watchers": watchers])
    }
  }

  private func read() async {
    do {
      let watchers = try await store.api.get(path, forceNetwork: true).items
      let users = try await store.api.get("/api/v1/identity/users", forceNetwork: true).items
      guard !Task.isCancelled, store.api.isActive else { return }
      phase = .loaded(Read(watchers: watchers, users: users))
    } catch {
      guard !Task.isCancelled, store.api.isActive else { return }
      BoardSettingsStore.log.notice("Board watchers were not read: \(error.localizedDescription, privacy: .public)")
      phase = .failed(projectsText("boardSettings.watchersLoadError"))
    }
  }
}

private func boardTeamName(_ team: ChatValue) -> String {
  let organisation = team["orgName"].text
  return organisation.isEmpty ? team["label"].text : organisation + " / " + team["label"].text
}

/// The other teams this live board is shared with, and what each may do with it.
struct BoardSharingTab: View {
  @ObservedObject var store: BoardSettingsStore

  @State private var phase: NessieLoadPhase<ChatValue> = .loading
  @State private var sharing = false
  @State private var teamID = ""
  @State private var access = "read"

  private var path: String { store.boardPath + "/sharing" }

  var body: some View {
    NessieLoadState(phase, skeleton: .list, retry: { Task { await read() } }, content: { read in list(read) })
      .task(id: store.revision) { await self.read() }
  }

  @ViewBuilder private func list(_ read: ChatValue) -> some View {
    let shared = read["teams"].items.filter { !$0["access"].text.isEmpty }
    let available = read["teams"].items.filter { $0["canGrant"].yes && $0["access"].text.isEmpty }
    let held = read["teams"].items.first { $0["teamId"].text == teamID }
    NessieSection(projectsText("boardSharing.sharedTeams"), footer: projectsText("boardSharing.intro")) {
      if shared.isEmpty {
        NessieEmptyState(
          projectsText("boardSharing.notShared"),
          message: available.isEmpty ? projectsText("boardSharing.empty") : nil, icon: .contacts)
      }
      ForEach(shared, id: \.self) { team in
        NessieListRow(
          team["label"].text, subtitle: team["orgName"].text.isEmpty ? nil : team["orgName"].text,
          accessory: .pill(projectsText("boardSharing." + team["access"].text))
        ) {
          teamID = team["teamId"].text
          access = team["access"].text
          sharing = true
        }
      }
      if !available.isEmpty {
        NessieListRow(
          projectsText(shared.isEmpty ? "boardSharing.first" : "boardSharing.share"),
          leading: .icon(.plus, tone: .accent)
        ) {
          teamID = ""
          access = "read"
          sharing = true
        }
      }
    }
    .nessieSheet(
      projectsText(held?["access"].text.isEmpty == false ? "boardSharing.edit" : "boardSharing.share"),
      isPresented: $sharing, subtitle: held.map(boardTeamName),
      confirm: NessieSheetAction(projectsText("common.save"), disabled: !canSave(read, held)) {
        if let held { Task { await save(held) } }
      }
    ) {
      choices(read, available: available, held: held)
    }
  }

  private func canSave(_ read: ChatValue, _ team: ChatValue?) -> Bool {
    guard let team, !store.busy, access != team["access"].text else { return false }
    if access.isEmpty { return true }
    guard team["canGrant"].yes else { return false }
    return access == "read" || read["canEdit"].yes
  }

  private func choices(_ read: ChatValue, available: [ChatValue], held: ChatValue?) -> some View {
    let current = held?["access"].text ?? ""
    let modes = ["read"] + ["comment", "contribute", "write"].filter { read["canEdit"].yes || current == $0 }
    var options = modes.map { NessieOption($0, projectsText("boardSharing." + $0)) }
    if !current.isEmpty { options.append(NessieOption("", projectsText("boardSharing.none"))) }
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if current.isEmpty {
        NessieFormField(projectsText("boardSharing.team")) {
          NessieSelect(
            projectsText("boardSharing.choose"), selection: $teamID,
            options: [NessieOption("", projectsText("boardSharing.choose"))]
              + available.map { NessieOption($0["teamId"].text, boardTeamName($0)) })
        }
      }
      NessieFormField(
        projectsText("boardSharing.access"),
        help: access == "contribute" ? projectsText("boardSharing.assignedTicketsHelp") : nil
      ) {
        NessieSelect(projectsText("boardSharing.access"), selection: $access, options: options)
      }
    }
    .nessiePageMargin()
  }

  private func save(_ team: ChatValue) async {
    let previous = team["access"].text
    let body: [String: Any] = [
      "organizationId": team["organizationId"].text, "teamId": team["teamId"].text,
      "previousAccess": previous.isEmpty ? NSNull() : previous,
      "access": access.isEmpty ? NSNull() : access
    ]
    let done = await store.change(projectsText("boardSettings.saveError")) {
      _ = try await store.api.get(path, "PUT", body)
    }
    if done { sharing = false }
  }

  private func read() async {
    do {
      let read = try await store.api.get(path, forceNetwork: true)
      guard !Task.isCancelled, store.api.isActive else { return }
      phase = .loaded(read)
    } catch {
      guard !Task.isCancelled, store.api.isActive else { return }
      BoardSettingsStore.log.notice("Board sharing was not read: \(error.localizedDescription, privacy: .public)")
      phase = .failed(projectsText("boardSettings.loadError"))
    }
  }
}
