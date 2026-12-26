import SwiftUI
import UniformTypeIdentifiers

private func replyText(_ key: String) -> String { settingsText("commsSavedReplies." + key) }

struct SettingsReplies: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @StateObject private var request = SettingsRequest()
  @State private var team = ChatValue.null
  @State private var spaces: [ChatValue] = []
  @State private var selected = ""
  @State private var creating = false
  @State private var name = ""
  @State private var loaded = false
  var body: some View {
    ThemedForm {
      Text(replyText("intro"))
      SettingsStatus(request: request) { Task { await load() } }
      if loaded {
        if team == .null { Text(replyText("noTeams")) }
        else if spaces.isEmpty {
          Text(replyText("noSpaces"))
          if creating {
            TextField(replyText("newSpace"), text: $name)
            Button(replyText("cancel")) { creating = false }
          }
          Button(replyText("createSpace")) {
            if creating { createSpace() } else { creating = true }
          }.disabled(creating && (name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || name.count > 200))
        } else if let space = spaces.first(where: { $0.id == selected }) {
          if spaces.count > 1 {
            Picker(replyText("space"), selection: $selected) {
              ForEach(spaces, id: \.id) { Text($0.label).tag($0.id) }
            }
          }
          SettingsSpaceReplies(api: api, space: space, navigate: navigate).id(space.id)
        }
      }
    }.disabled(request.pending).navigationTitle(replyText("title")).task { await load() }
  }
  private func load() async {
    await request.run {
      loaded = false
      team = try await api.get("/api/v1/identity/teams").items.first { $0.id == api.teamID } ?? .null
      var rows: [ChatValue] = []
      if team != .null {
        var cursor = ""
        repeat {
          let page = try await api.page("/api/v1/knowledge/spaces?limit=200" + (cursor.isEmpty ? "" : "&cursor=" + settingsSegment(cursor)))
          rows += page["data"].items.filter { $0["teamId"].text == team.id }
          cursor = page["meta"]["nextCursor"].text
        } while !cursor.isEmpty
      }
      spaces = rows
      if !rows.contains(where: { $0.id == selected }) { selected = rows.first?.id ?? "" }
      loaded = true
    }
  }
  private func createSpace() {
    Task { await request.run {
      guard team.id == api.teamID else { return }
      let space = try await api.get("/api/v1/knowledge/spaces", "POST", [
        "name": name.trimmingCharacters(in: .whitespacesAndNewlines), "teamId": team.id,
        "projectId": team["projectId"].settingsJSON, "visibility": "team"])
      spaces.append(space)
      selected = space.id
      creating = false
      name = ""
    } }
  }
}

private struct SettingsSpaceReplies: View {
  let api: ChatAPI
  let space: ChatValue
  let navigate: (String) -> Void
  @StateObject private var write = SettingsRequest()
  @State private var query = ""
  @State private var pages: [ChatValue] = []
  @State private var cursor = ""
  @State private var searching = false
  @State private var searchError = ""
  @State private var refresh = UUID()
  @State private var editor = false
  @State private var title = ""
  @State private var content = ""
  @State private var unpublished = ChatValue.null
  @State private var importHelp = false
  @State private var choosing = false
  @State private var notice = ""
  private var path: String { "/api/v1/knowledge/spaces/" + settingsSegment(space.id) }
  private var docs: String { "/knowledge-base/spaces/" + settingsSegment(space.id) }
  var body: some View {
    Section {
      if space["canWrite"].yes {
        Button(replyText("newReplyAction")) { editor = true }
        DisclosureGroup(replyText("importAction"), isExpanded: $importHelp) {
          Text(replyText("importSummary"))
          DisclosureGroup(replyText("importFormat")) { Text(replyText("importHelp")) }
          Button(replyText("importAction")) { choosing = true }
        }
      }
      Button(replyText("openKnowledge")) { navigate(docs) }
      if !notice.isEmpty { Text(notice) }
      if !write.problem.isEmpty { Text(write.problem).foregroundStyle(.red) }
      if write.pending { ProgressView() }
      TextField(replyText("search"), text: $query)
      ForEach(pages, id: \.id) { page in
        Button { navigate(docs + "?pageId=" + settingsSegment(page.id)) } label: {
          VStack(alignment: .leading) {
            Text(page["title"].text)
            if !page["summary"].text.isEmpty { Text(page["summary"].text).font(.subheadline) }
            Text(replyText(page["status"].text == "published" ? "published" : "draft")).font(.caption)
          }
        }
      }
      if searching { ProgressView() }
      else if !searchError.isEmpty {
        Text(searchError)
        Button(settingsText("commsOutbox.history.retry")) { refresh = UUID() }
      } else if !cursor.isEmpty {
        Button(replyText("more")) { Task { await search(more: true) } }
      } else if pages.isEmpty { Text(replyText("empty")) }
    }.disabled(write.pending)
    .task(id: query + refresh.uuidString) { await search(more: false) }
    .sheet(isPresented: $editor) {
      NavigationStack {
        ThemedForm {
          Text(replyText("createReplyLead"))
          TextField(replyText("newReply"), text: $title).disabled(unpublished != .null)
          TextField(replyText("save.body"), text: $content, axis: .vertical).disabled(unpublished != .null)
          if !write.problem.isEmpty { Text(write.problem).foregroundStyle(.red) }
          Button(replyText("createReply")) { publish() }
            .disabled(title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || title.count > 240 ||
              content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          Button(replyText("cancel")) { editor = false; unpublished = .null; title = ""; content = "" }
        }.navigationTitle(replyText("newReplyAction")).disabled(write.pending)
      }.interactiveDismissDisabled(write.pending)
    }
    .fileImporter(isPresented: $choosing, allowedContentTypes: [.json]) { result in
      guard case .success(let url) = result else {
        if case .failure(let error) = result, (error as NSError).code != NSUserCancelledError {
          write.problem = error.localizedDescription
        }
        return
      }
      Task { await write.run {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        guard let data = try file.read(upToCount: 2_000_001), data.count <= 2_000_000,
          let json = String(data: data, encoding: .utf8) else { throw ChatFailure(message: replyText("importFailed")) }
        let result = try await api.get(path + "/saved-reply-import", "POST", ["exportJson": json])
        notice = ["created", "updated", "unchanged"].reduce(replyText("importDone")) {
          $0.replacingOccurrences(of: "{{" + $1 + "}}", with: String(result[$1].count))
        }
        refresh = UUID()
      } }
    }
  }
  @State private var searchGeneration = UUID()

  private func search(more: Bool) async {
    let filter = query, generation = refresh
    var body: [String: Any] = ["spaceId": space.id, "labels": ["comms-saved-reply"], "mode": "keyword", "limit": 50]
    if more {
      guard !searching, !cursor.isEmpty else { return }
      body["cursor"] = cursor
    } else {
      searchGeneration = UUID()
      pages = []
      cursor = ""
    }
    let request = searchGeneration
    let requestedCursor = cursor
    if !filter.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { body["query"] = filter.trimmingCharacters(in: .whitespacesAndNewlines) }
    searching = true
    searchError = ""
    do {
      let response = try await api.page("/api/v1/knowledge/search", "POST", body)
      guard api.isActive, !Task.isCancelled, query == filter, refresh == generation,
        request == searchGeneration, requestedCursor == cursor else { return }
      pages += response["data"].items.map { $0["page"] }.filter { $0["kind"].text == "document" }
      cursor = response["meta"]["nextCursor"].text
    } catch {
      guard api.isActive, !Task.isCancelled, query == filter, refresh == generation,
        request == searchGeneration, requestedCursor == cursor else { return }
      searchError = error.localizedDescription
    }
    searching = false
  }
  private func publish() {
    Task { await write.run {
      guard space["canWrite"].yes else { return }
      if unpublished == .null {
        unpublished = try await api.get(path + "/pages", "POST", ["labels": ["comms-saved-reply"],
          "title": title.trimmingCharacters(in: .whitespacesAndNewlines), "body": content.trimmingCharacters(in: .whitespacesAndNewlines)])
      }
      guard !unpublished["latestVersion"].id.isEmpty else { throw ChatFailure(message: replyText("replyCreateFailed")) }
      try await api.get("/api/v1/knowledge/pages/" + settingsSegment(unpublished.id) + "/publish",
        "POST", ["expectedVersionId": unpublished["latestVersion"].id])
      notice = replyText("replyCreated").replacingOccurrences(of: "{{title}}", with: title)
      editor = false; unpublished = .null; title = ""; content = ""; refresh = UUID()
    } }
  }
}
