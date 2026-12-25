import NessieUI
import SwiftUI

/// Picks one of the team's documents: its space first, then the document.
struct ReachDocumentPicker: View {
  let api: ChatAPI
  let kind: ReachAttachments.Kind
  let selected: ChatValue
  let select: (ChatValue) -> Void
  @State private var spaces: [ChatValue] = []
  @State private var shared: [ChatValue] = []
  @State private var pages: [ChatValue] = []
  @State private var root: String?
  @State private var query = ""
  @State private var loading = false
  @State private var error = ""
  @State private var reload = 0

  private var sharedRow: ChatValue? { shared.first { "shared:" + $0.id == root } }
  private var space: String { sharedRow?["home"]["spaceId"].text ?? root ?? "" }
  private var options: [NessieOption<String>] {
    spaces.map { NessieOption($0.id, $0.label, icon: .folder) }
      + shared.map { NessieOption("shared:" + $0.id, $0.label, icon: .share) }
  }
  private var choices: [ChatValue] {
    pages.filter { row in
      guard row["spaceId"].text == space else { return false }
      let fits = kind == .video
        ? row["kind"].text == "file" && row["mime"].text.hasPrefix("video/")
        : ["document", "file"].contains(row["kind"].text)
      return fits && (query.isEmpty || title(row).localizedStandardContains(query))
    }
  }

  var body: some View {
    NessieFormField(
      reachText("m.documentSpace"), help: reachText(kind == .video ? "m.videoHelp" : "m.documentHelp")
    ) {
      NessieSelect(reachText("m.documentSpace"), selection: $root, options: options)
    }
    .nessiePageMargin()
    .task(id: reload) {
      do {
        async let available = all("/api/v1/knowledge/spaces", ["includePersonal": "true"])
        async let shares = all("/api/v1/knowledge/shared-with-me", [:])
        (spaces, shared) = try await (available, shares); error = ""
        if options.count == 1 { root = options.first?.value }
      } catch { if !Task.isCancelled { spaces = []; shared = []; self.error = reachOutboxRefusal(error, reachText("b.problem.load")) } }
    }
    .task(id: [root ?? "", String(reload)]) {
      select(.null); pages = []; query = ""
      guard UUID(uuidString: space) != nil else { return }
      loading = true
      defer { loading = false }
      do {
        let response = try await api.get(reachURL("/api/v1/knowledge/spaces/" + space + "/page-summaries",
          ["sharedRootPageId": sharedRow?.id ?? ""]))
        try Task.checkCancellation()
        pages = response.items; error = ""
      } catch { if !Task.isCancelled { self.error = reachOutboxRefusal(error, reachText("b.problem.load")) } }
    }
    if !error.isEmpty { NessieErrorState(error, layout: .inline) { reload += 1 } }
    if loading { NessieSpinner() }
    if !pages.isEmpty {
      NessieSearchField(text: $query).nessiePageMargin()
      LazyVStack(spacing: NessieSpace.s0) {
        ForEach(choices, id: \.id) { row in
          NessieChoiceRow(title(row), isSelected: selected.id == row.id) { select(row) }
        }
      }
    }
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
