import SwiftUI

extension ChatPalette {
  /// The language the person chose for the app, for dates and relative times.
  var contentLocale: Locale { Locale(identifier: values["language"] ?? "en-GB") }
}

/// Details › People for a room: who is in it, and for somebody who may manage it, adding and
/// removing people. Whoever may add is the server's `viewerCanManage`; a direct message's group
/// is fixed and never reaches here.
struct ConversationPeopleSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let api: ChatAPI
  let context: ConversationContext
  let changed: () -> Void
  @State private var members: [ChatValue] = []
  @State private var candidates: [ChatValue] = []
  @State private var query = ""
  @State private var loaded = false
  @State private var busy: Set<String> = []
  @State private var problem: String?

  private func matches(_ name: String, _ extra: String = "") -> Bool {
    query.isEmpty || name.localizedCaseInsensitiveContains(query) || extra.localizedCaseInsensitiveContains(query)
  }

  private var visibleMembers: [ChatValue] { members.filter { matches($0["displayName"].text) } }

  private var available: [ChatValue] {
    let inRoom = Set(members.map { $0["userId"].text })
    return candidates.filter {
      $0["deactivatedAt"] == .null && !inRoom.contains($0.id) && $0.id != context.userID
        && matches($0["displayName"].text, $0["email"].text)
    }
  }

  @MainActor private func load() async {
    do {
      let roster = try await api.get("/api/v1/messaging/channels/" + context.channel.id + "/members")
      members = roster.items
      if context.canManage { candidates = try await api.get("/api/v1/identity/users").items }
      loaded = true
      problem = nil
    } catch where !Task.isCancelled { problem = error.localizedDescription } catch {}
  }

  @MainActor private func change(_ person: String, _ work: @escaping () async throws -> Void) {
    guard !busy.contains(person) else { return }
    busy.insert(person)
    Task {
      defer { busy.remove(person) }
      do {
        try await work()
        problem = nil
        await load()
        changed()
      } catch { problem = error.localizedDescription }
    }
  }

  private func memberRow(_ person: ChatValue) -> some View {
    let id = person["userId"].text
    let displayName = person["displayName"].text.isEmpty ? L("Member") : person["displayName"].text
    let identity = ChatIdentity(
      name: displayName, userID: id, uoaSub: person["uoaSub"].text,
      attachment: person["avatarAttachmentId"].text,
      remote: person["avatarUrl"].text.hasPrefix("https://") ? person["avatarUrl"].text : "")
    return HStack(spacing: 10) {
      ChatAuthorAvatar(api: api, identity: identity, size: 32)
      Text(displayName)
      if id == context.userID { Text(L("(you)")).foregroundStyle(palette.textMuted) }
      Spacer()
      if context.canManage && id != context.userID {
        Button(role: .destructive) {
          change(id) { try await api.get("/api/v1/messaging/channels/" + context.channel.id + "/members/" + id, "DELETE") }
        } label: { Image(systemName: "minus.circle") }
          .buttonStyle(.borderless).disabled(busy.contains(id)).accessibilityLabel(L("Remove from channel"))
      }
    }.listRowBackground(palette.surface)
  }

  private func candidateRow(_ person: ChatValue) -> some View {
    HStack(spacing: 10) {
      ChatAuthorAvatar(api: api, identity: .person(person, fallbackName: person["displayName"].text), size: 32)
      VStack(alignment: .leading) {
        HStack(spacing: 6) {
          Text(person["displayName"].text)
          if person["guest"].yes { ChatBadge(text: L("guest")) }
        }
        if !person["email"].text.isEmpty {
          Text(person["email"].text).font(.caption).foregroundStyle(palette.textMuted)
        }
      }
      Spacer()
      Button {
        change(person.id) {
          try await api.get("/api/v1/messaging/channels/" + context.channel.id + "/members", "POST", ["userId": person.id])
        }
      } label: { Image(systemName: "plus.circle") }
        .buttonStyle(.borderless).disabled(busy.contains(person.id)).accessibilityLabel(L("Add"))
    }.listRowBackground(palette.surface)
  }

  var body: some View {
    NavigationStack {
      List {
        Section {
          TextField(L("Search people"), text: $query, prompt: Text(L("Search people")).foregroundColor(palette.textMuted))
            .accessibilityLabel(L("Search people")).listRowBackground(palette.controlSurface)
        }
        if let problem {
          Text(problem).foregroundStyle(palette.danger).listRowBackground(palette.surface)
        }
        Section(L("People")) {
          ForEach(visibleMembers, id: \.self) { memberRow($0) }
          if loaded && visibleMembers.isEmpty {
            Text(L("Nobody here matches that search.")).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          }
        }
        if context.canManage {
          Section(L("Add people")) {
            ForEach(available, id: \.self) { candidateRow($0) }
            if loaded && available.isEmpty {
              Text(L("No people are available to add.")).foregroundStyle(palette.textMuted)
                .listRowBackground(palette.surface)
            }
          }
        } else if context.isRoom {
          Text(L("Only members of this channel, or an organisation owner or admin, can add people to it."))
            .font(.footnote).foregroundStyle(palette.textMuted).listRowBackground(palette.surface)
        }
      }
      .scrollContentBackground(.hidden).background(palette.surface)
      .foregroundStyle(palette.text).tint(palette.link)
      .navigationTitle(L("People")).navigationBarTitleDisplayMode(.inline)
      .toolbar { Button(L("Done")) { dismiss() } }
      .task { await load() }
    }
    .background(NativeChatStatusInkObserver())
  }
}
