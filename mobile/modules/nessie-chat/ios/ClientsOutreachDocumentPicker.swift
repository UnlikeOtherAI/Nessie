import SwiftUI

struct ReachDocumentPicker: View {
  let api: ChatAPI
  let kind: String
  @Binding var selected: ChatValue
  @State private var spaces: [ChatValue] = []
  @State private var shared: [ChatValue] = []
  @State private var pages: [ChatValue] = []
  @State private var root = ""
  @State private var error = ""
  @State private var reload = 0
  var sharedRow: ChatValue? { shared.first { "shared:" + $0.id == root } }
  var space: String { sharedRow?["home"]["spaceId"].text ?? root }
  var choices: [ChatValue] {
    pages.filter { row in
      guard row["spaceId"].text == space else { return false }
      switch kind {
      case "picture": return row["kind"].text == "file" && ReachMedia.pictureTypes.contains(row["mime"].text)
      case "video": return row["kind"].text == "file" && row["mime"].text.hasPrefix("video/")
      default: return ["document", "file"].contains(row["kind"].text)
      }
    }
  }
  var body: some View {
    Picker(reachText("m.documentSpace"), selection: $root) {
      Text(reachText("m.documentSpace")).tag("")
      ForEach(spaces, id: \.id) { Text($0.label).tag($0.id) }
      if !shared.isEmpty {
        Section(reachText("sharedWithMe")) {
          ForEach(shared, id: \.id) { Text($0.label).tag("shared:" + $0.id) }
        }
      }
    }
    Picker(reachText("m." + kind), selection: Binding(get: { selected.id },
      set: { id in selected = choices.first { $0.id == id } ?? .null })) {
      Text(reachText("m." + kind)).tag("")
      ForEach(choices, id: \.id) { Text(title($0)).tag($0.id) }
    }.task(id: reload) {
      do {
        async let available = all("/api/knowledge-base/spaces", ["includePersonal": "true"])
        async let shares = all("/api/knowledge-base/shared-with-me", [:])
        (spaces, shared) = try await (available, shares); error = ""
      } catch { if !Task.isCancelled { spaces = []; shared = []; self.error = error.localizedDescription } }
    }
    .task(id: [root, String(reload)]) {
      selected = .null; pages = []
      guard UUID(uuidString: space) != nil else { return }
      do {
        let response = try await api.get(reachURL("/api/knowledge-base/spaces/" + space + "/page-summaries",
          ["sharedRootPageId": sharedRow?.id ?? ""]))
        try Task.checkCancellation()
        pages = response.items; error = ""
      } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
    if !error.isEmpty { ReachFailure(message: error) { reload += 1 } }
  }
  private func title(_ row: ChatValue) -> String {
    var parts = [row.label]
    var parent = row["parentPageId"].text
    var seen: Set<String> = [row.id]
    while !parent.isEmpty, seen.insert(parent).inserted, let folder = pages.first(where: { $0.id == parent }) {
      parts.insert(folder.label, at: 0); parent = folder["parentPageId"].text
    }
    return parts.joined(separator: " / ")
  }
  private func all(_ path: String, _ parameters: [String: String]) async throws -> [ChatValue] {
    var next = "", seen = Set<String>(), result: [ChatValue] = []
    repeat {
      var query = parameters
      query["cursor"] = next
      let response = try await api.page(reachURL(path, query))
      try Task.checkCancellation()
      result += response["data"].items
      next = response["meta"]["hasMore"].yes ? response["meta"]["nextCursor"].text : ""
    } while !next.isEmpty && seen.insert(next).inserted
    return result
  }
}
