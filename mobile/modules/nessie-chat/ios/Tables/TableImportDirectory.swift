import Foundation

/// A space or an importable page shown in the Documents picker.
struct TableImportDocument: Identifiable, Hashable {
  let id: String
  let title: String

  static func accepts(kind: String, title: String) -> Bool {
    kind == "spreadsheet" || (kind == "file" && tableImportableName(title))
  }
}

func tableImportableName(_ name: String) -> Bool {
  ["csv", "tsv", "xlsx"].contains((name as NSString).pathExtension.lowercased())
}

/// Each read owns its result, including failures. Selecting A, B and A again
/// must discard both earlier replies, even when the space ID matches.
struct TableImportDirectory {
  private(set) var spaces: [TableImportDocument] = []
  private(set) var spaceID: String?
  private(set) var documents: [TableImportDocument] = []
  private(set) var failure: String?
  private(set) var pending: UUID?

  mutating func begin(_ id: String?) -> UUID? {
    if let id, !spaces.contains(where: { $0.id == id }) { return nil }
    if pending != nil && id == spaceID { return nil }
    if id == nil { spaces = [] }
    spaceID = id
    documents = []
    failure = nil
    let token = UUID()
    pending = token
    return token
  }

  mutating func finish(_ token: UUID, items: [TableImportDocument] = [], failure: String? = nil) {
    guard token == pending else { return }
    pending = nil
    self.failure = failure
    if spaceID == nil { spaces = items } else { documents = items }
  }
}
