import NessieUI
import SwiftUI

/// People (`/info/members` + `/info/members/add`) inside `ChannelInfoView`.
@MainActor struct ChannelInfoPeopleView: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channel: ChatValue
  let directory: ChatDirectory
  let boundAgents: [ChatValue]
  let isRoom: Bool
  let startAddingPeople: Bool
  let agentsFirst: Bool
  let navigate: (String) -> Void
  let onChannelUpdated: (ChatValue) -> Void
  let onMembersChanged: (Int) -> Void

  @State private var members: [ChatValue] = []
  @State private var candidates: [ChatValue] = []
  @State private var projectMembers: Set<String> = []
  @State private var query = ""
  @State private var adding = false
  @State private var reading = true
  @State private var readID = UUID()
  @State private var readProblem: String?
  @State private var busy: Set<String> = []
  @State private var removing: ChatValue?
  @State private var problem: String?

  private var canManage: Bool { isRoom && channel["viewerCanManage"].yes }

  private var userByID: [String: ChatValue] {
    Dictionary(candidates.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
  }

  private func matches(_ name: String, _ extra: String = "") -> Bool {
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return q.isEmpty || name.localizedCaseInsensitiveContains(q) || extra.localizedCaseInsensitiveContains(q)
  }

  private var filteredMembers: [ChatValue] {
    members.filter { row in
      let uid = row["userId"].text
      let email = userByID[uid]?["email"].text ?? ""
      return matches(row["displayName"].text, email)
    }
  }

  private var searching: Bool { !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  private var agentMatch: Bool {
    boundAgents.contains { matches($0["name"].text, $0["role"].text) }
      || channel["personalAssistantPresences"].items.contains { presence in
        let name = presence["displayName"].text
        return matches(name.isEmpty ? L("Personal Assistant") : name)
      }
  }

  private var availableCandidates: [ChatValue] {
    guard !reading else { return [] }
    let inRoom = Set(members.map { $0["userId"].text })
    return candidates.filter {
      $0["deactivatedAt"] == .null && !inRoom.contains($0.id) && $0.id != api.userID
        // A guest of the team only joins rooms of a project they already belong to.
        && (!$0["guest"].yes || projectMembers.contains($0.id))
        && matches($0["displayName"].text, $0["email"].text)
    }
  }

  @MainActor private func load() async {
    // A refresh after a write can overtake a pull-to-refresh or an earlier write.
    let request = UUID()
    readID = request
    reading = true
    readProblem = nil
    members = []
    candidates = []
    projectMembers = []
    defer { if readID == request { reading = false } }
    do {
      async let rosterTask = api.get("/api/v1/messaging/channels/" + channel.id + "/members", forceNetwork: true)
      async let usersTask = api.get("/api/v1/identity/users", forceNetwork: true)
      let roster = try await rosterTask
      guard readID == request, !Task.isCancelled else { return }
      members = roster.items
      onMembersChanged(roster.items.count)
      let users = try await usersTask
      guard readID == request, !Task.isCancelled else { return }
      candidates = users.items
      let project = channel["scope"].text == "project" ? channel["projectId"].text : ""
      if canManage, !project.isEmpty, candidates.contains(where: { $0["guest"].yes }) {
        let rows = try await api.get("/api/v1/tasks/projects/" + project + "/members", forceNetwork: true)
        guard readID == request, !Task.isCancelled else { return }
        projectMembers = Set(rows.items.map { $0["userId"].text })
      }
    } catch where !Task.isCancelled && readID == request {
      readProblem = chatFormError(error, "Something went wrong. Try again.")
    } catch {}
  }

  @MainActor private func mutate(_ id: String, _ refusal: String, _ work: @escaping () async throws -> Void) {
    guard busy.insert(id).inserted else { return }
    Task {
      defer { busy.remove(id) }
      do {
        try await work()
        problem = nil
        await load()
      } catch {
        problem = chatFormError(error, refusal)
      }
    }
  }

  private var agents: some View {
    ChannelInfoAgentsView(
      api: api, channel: channel, directory: directory, boundAgents: boundAgents, navigate: navigate,
      onChannelUpdated: onChannelUpdated, query: query)
  }

  var body: some View {
    List {
      Section {
        NessieSearchField(text: $query, placeholder: L(adding ? "Search people" : "channel.searchMembers"))
          .listRowBackground(palette.controlSurface)
      }
      if agentsFirst && !adding { agents }

      if reading {
        NessieSpinner(L("Loading…")).listRowBackground(palette.surface)
      } else if let readProblem {
        NessieErrorState(readProblem, layout: .inline) { Task { await load() } }
          .listRowBackground(palette.surface)
      }

      if let problem {
        Section {
          Text(problem).font(.footnote).foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }
      }

      if adding && canManage {
        Section {
          Text(L("details.alreadyHere")).font(.footnote).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
          ForEach(availableCandidates, id: \.id) { person in
            HStack(spacing: 10) {
              ChatAuthorAvatar(
                api: api, identity: .person(person, fallbackName: person["displayName"].text), size: 32)
              VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                  Text(person["displayName"].text).foregroundStyle(palette.text)
                  if person["guest"].yes { ChatBadge(text: L("guest")) }
                }
                if !person["email"].text.isEmpty {
                  Text(person["email"].text).font(.caption).foregroundStyle(palette.textMuted)
                }
              }
              Spacer()
              Button(L("Add")) {
                mutate(person.id, "details.addPersonFailed") {
                  try await api.get("/api/v1/messaging/channels/" + channel.id + "/members", "POST", ["userId": person.id])
                }
              }
              .buttonStyle(.borderless)
              .disabled(busy.contains(person.id))
            }.listRowBackground(palette.surface)
          }
          if !reading && readProblem == nil && availableCandidates.isEmpty {
            Text(L("No people are available to add.")).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          }
        } header: {
          HStack {
            Text(L("Add people"))
            Spacer()
            Button(L("Done")) { adding = false }
              .font(.caption.weight(.semibold))
          }
        }
      }

      Section {
        ForEach(filteredMembers, id: \.self) { row in
          let uid = row["userId"].text
          let user = userByID[uid]
          HStack(spacing: 10) {
            ChatAuthorAvatar(
              api: api,
              identity: ChatIdentity(
                name: row["displayName"].text.isEmpty ? L("Member") : row["displayName"].text,
                userID: uid,
                uoaSub: row["uoaSub"].text.isEmpty ? (user?["uoaSub"].text ?? "") : row["uoaSub"].text,
                attachment: row["avatarAttachmentId"].text.isEmpty
                  ? (user?["avatarAttachmentId"].text ?? "") : row["avatarAttachmentId"].text,
                remote: {
                  let raw = row["avatarUrl"].text.isEmpty ? (user?["avatarUrl"].text ?? "") : row["avatarUrl"].text
                  return raw.hasPrefix("https://") ? raw : ""
                }()),
              size: 32)
            VStack(alignment: .leading, spacing: 2) {
              HStack(spacing: 4) {
                Text(row["displayName"].text.isEmpty ? L("Member") : row["displayName"].text)
                if uid == api.userID {
                  Text(L("(you)")).foregroundStyle(palette.textMuted)
                }
                if user?["guest"].yes == true { ChatBadge(text: L("guest")) }
              }
              if let email = user?["email"].text, !email.isEmpty {
                Text(email).font(.caption).foregroundStyle(palette.textMuted)
              }
            }
            Spacer()
            if canManage && uid != api.userID {
              Button(role: .destructive) { removing = row } label: {
                Image(systemName: "minus.circle")
              }
              .buttonStyle(.borderless)
              .disabled(busy.contains(uid))
              .accessibilityLabel(L("Remove from channel"))
            }
          }.listRowBackground(palette.surface)
        }
        if !reading && readProblem == nil && filteredMembers.isEmpty && searching && !agentMatch {
          Text(L("Nobody here matches that search.")).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        }
        if canManage && !adding && !searching {
          Button(L("Add people")) { adding = true }
            .listRowBackground(palette.surface)
        }
      } header: {
        if !filteredMembers.isEmpty || !searching { Text(L("People")) }
      }

      if !agentsFirst && !adding { agents }
    }
    .listStyle(.insetGrouped)
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .listRowSeparatorTint(palette.divider)
    .onAppear {
      if startAddingPeople && canManage { adding = true }
    }
    .alert(String(format: L("channel.removeMemberQuestion"), removing?["displayName"].text ?? L("Member")),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing
    ) { person in
      Button(L("Remove"), role: .destructive) {
        let uid = person["userId"].text
        guard canManage, !uid.isEmpty, uid != api.userID, members.contains(where: { $0["userId"].text == uid }) else { return }
        mutate(uid, "details.removePersonFailed") {
          try await api.get("/api/v1/messaging/channels/" + channel.id + "/members/" + uid, "DELETE")
        }
      }
      Button(L("Cancel"), role: .cancel) {}
    }
    .task(id: channel.id) { await load() }
    .refreshable { await load() }
  }
}
