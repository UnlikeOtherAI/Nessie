import SwiftUI

/// A "/" just typed at the start or after a space asks for a saved reply, as on the web.
func inboxSlashTyped(_ old: String, _ new: String) -> Bool {
  new == old + "/" && (old.last?.isWhitespace ?? true)
}

/// The reply in place of the "/" that asked for it, or after what is already written.
func inboxWithSavedReply(_ text: String, _ reply: String) -> String {
  if text == "/" { return reply }
  if text.hasSuffix("/"), text.dropLast().last?.isWhitespace == true { return String(text.dropLast()) + reply }
  return text.isEmpty ? reply : text + " " + reply
}

struct ClientsInboxSavedReplies: View {
  let api: ChatAPI
  let team: String
  let bodyText: String
  let insert: (String) -> Void
  let navigate: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var spaces: [ChatValue] = []
  @State private var space = ""
  @State private var query = ""
  @State private var hits: [ChatValue] = []
  @State private var cursor = ""
  @State private var writing = false
  @State private var title = ""
  @State private var content = ""
  @State private var error = ""
  @State private var busy = false
  private let label = "comms-saved-reply"

  var body: some View {
    NavigationStack {
      ThemedList {
        if !spaces.isEmpty {
          Picker(inboxText("saved.space"), selection: $space) {
            ForEach(spaces, id: \.id) { Text($0.label).tag($0.id) }
          }
          if writing {
            Text(inboxText("saved.save.review")).font(.caption)
            TextField(inboxText("saved.save.name"), text: $title)
            TextField(inboxText("saved.save.body"), text: $content, axis: .vertical)
            Button(inboxText("saved.save.draft")) { Task { await save() } }
              .disabled(title.isEmpty || content.isEmpty || spaces.first { $0.id == space }?["canWrite"].yes != true)
          } else {
            TextField(inboxText("saved.search"), text: $query)
            if hits.isEmpty { Text(inboxText("saved.picker.empty")) }
            ForEach(hits, id: \.id) { hit in
              Button { Task { await select(hit) } } label: {
                VStack(alignment: .leading) {
                  Text(hit["title"].text)
                  if !hit["summary"].text.isEmpty { Text(hit["summary"].text).font(.caption).lineLimit(1) }
                }
              }
            }
            if !cursor.isEmpty { Button(inboxText("saved.more")) { Task { await search(more: true) } } }
            if !bodyText.isEmpty && spaces.first(where: { $0.id == space })?["canWrite"].yes == true {
              Button(inboxText("saved.picker.saveDraft")) { content = bodyText; writing = true }
            }
          }
        } else if !busy {
          Text(inboxText("saved.noSpaces"))
          Button(inboxText("saved.manage")) { dismiss(); navigate("/comms/saved-replies") }
        }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
      }
      .navigationTitle(inboxText("composer.savedReplies"))
      .toolbar { Button(inboxText("tickets.cancel")) { dismiss() } }
      .disabled(busy)
      .task {
        busy = true
        defer { busy = false }
        do {
          var next = ""
          var all: [ChatValue] = []
          repeat {
            let page = try await api.page(inboxPath("/api/v1/knowledge/spaces", ["limit": "200", "cursor": next]))
            all += page["data"].items.filter { $0["teamId"].text == team }
            next = page["meta"]["nextCursor"].text
          } while !next.isEmpty && !Task.isCancelled
          spaces = all
          space = all.first?.id ?? ""
        } catch { self.error = inboxText("saved.picker.unavailable") }
      }
      .task(id: [space, query]) {
        if !space.isEmpty {
          do { try await Task.sleep(nanoseconds: 200_000_000) } catch { return }
          await search()
        }
      }
    }
  }
  @MainActor private func search(more: Bool = false) async {
    var input: [String: Any] = ["spaceId": space, "labels": [label], "limit": 50, "mode": "keyword"]
    if !query.isEmpty { input["query"] = query }
    if more { input["cursor"] = cursor }
    do {
      let result = try await api.page("/api/v1/knowledge/search", "POST", input)
      try Task.checkCancellation()
      let rows = result["data"].items.map { $0["page"] }.filter {
        $0["kind"].text == "document" && $0["status"].text == "published" && !$0["publishedVersion"]["body"].text.isEmpty
      }
      hits = (more ? hits : []) + rows
      cursor = result["meta"]["nextCursor"].text
      error = ""
    } catch { if !Task.isCancelled { self.error = inboxText("saved.picker.unavailable") } }
  }
  @MainActor private func select(_ hit: ChatValue) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let page = try await api.get("/api/v1/knowledge/pages/" + inboxSegment(hit.id))
      guard page["spaceId"].text == space, page["labels"].items.contains(.string(label)),
        page["status"].text == "published", !page["publishedVersion"]["body"].text.isEmpty else {
        throw ChatFailure(message: inboxText("saved.picker.unavailable"))
      }
      insert(page["publishedVersion"]["body"].text)
      dismiss()
    } catch { self.error = inboxText("saved.picker.unavailable") }
  }
  @MainActor private func save() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let page = try await api.get("/api/v1/knowledge/spaces/" + inboxSegment(space) + "/pages", "POST",
        ["title": title, "body": content, "labels": [label]])
      dismiss()
      navigate(inboxPath("/knowledge-base/spaces/" + inboxSegment(space), ["pageId": page.id]))
    } catch { self.error = inboxText("saved.picker.unavailable") }
  }
}
