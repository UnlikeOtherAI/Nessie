import Combine
import SwiftUI

/// Which space, and which file or folder of it (`useDocumentPicker`), as two selects.
@MainActor final class AutoDocumentPicker: ObservableObject {
  enum Mode: String { case file, folder }

  let mode: Mode
  @Published private(set) var chosenSpace: String?
  let spaces = AutoPages()
  let pages = AutoQuery()
  private var links: [AnyCancellable] = []

  init(_ mode: Mode) {
    self.mode = mode
    links = [
      spaces.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() },
      pages.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }
    ]
  }

  var spacesPath: String { spaces.path("/api/v1/knowledge/spaces") }

  func pagesPath(_ selectedSpace: String) -> String? {
    let space = chosenSpace ?? selectedSpace
    return space.isEmpty ? nil : "/api/v1/knowledge/spaces/" + Auto.segment(space) + "/page-summaries"
  }

  private func options(_ space: String) -> [ChatValue] {
    (pages.data?.items ?? []).filter { page in
      guard page["spaceId"].text == space else { return false }
      let kind = page["kind"].text
      return mode == .folder ? kind == "folder" : kind == "file" || kind == "spreadsheet"
    }
  }

  /// The picker's lines. `select` gets the space, and the page once one is chosen.
  func items(
    _ session: AdminSession, label: String, selected: String, space: String, disabled: Bool = false,
    select: @escaping (String, ChatValue?) -> Void
  ) -> [AutoItem] {
    let prefix = mode.rawValue + "-"
    let failed = adminText("knowledgeContent.documentPicker.loadError")
    var items: [AutoItem] = []
    let current = chosenSpace ?? space
    if let pending = spaces.state(session, failed, prefix: prefix + "spaces-") {
      items += pending
    } else {
      let title = adminText("knowledgeContent.documentPicker.space", ["label": label])
      if disabled {
        items.append(.row(prefix + "space", title, detail: spaces.rows.first { $0.id == current }?["name"].text))
      } else {
        let listed = spaces.rows.contains { $0.id == current }
        items.append(.select(
          prefix + "space", title, listed ? current : "",
          [("", adminText("knowledgeContent.documentPicker.chooseSpace"))]
            + spaces.rows.map { ($0.id, $0["name"].text) }
        ) { [weak self] next in
          guard let self else { return }
          chosenSpace = next
          if mode == .folder { select(next, nil) }
        })
        items += spaces.pager(prefix + "pager")
      }
    }
    guard !current.isEmpty else { return items }
    if let pending = pages.state(session, failed, prefix: prefix + "pages-") { return items + pending }
    let options = self.options(current)
    if disabled {
      items.append(.row(prefix + "document", label, detail: options.first { $0.id == selected }?["title"].text))
      return items
    }
    let none = mode == .folder ? adminText("knowledgeContent.documentPicker.spaceRoot")
      : adminText("knowledgeContent.documentPicker.chooseFile")
    items.append(.select(
      prefix + "document", label, options.contains { $0.id == selected } ? selected : "",
      [("", none)] + options.map { ($0.id, $0["title"].text) }
    ) { next in select(current, options.first { $0.id == next }) })
    return items
  }
}
