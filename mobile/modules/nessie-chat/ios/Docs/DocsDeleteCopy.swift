import Foundation

/// Delete, in the words of what happens, asked once or twice as the web asks it: a second time for several items,
/// or for a folder that holds more than one.
struct DocsDeleteCopy {
  let pages: [DocsPage]
  /// What the one folder being deleted holds; nil when the server could not say.
  let folderCount: Int?

  var asksTwice: Bool {
    guard pages.count == 1, let page = pages.first else { return true }
    guard page.kind == "folder" else { return false }
    return folderCount.map { $0 > 1 } ?? true
  }

  private var items: String { docsCount("delete.items", pages.count) }

  func title(final: Bool) -> String {
    if final { return docsText("delete.finalTitle") }
    if pages.count == 1, let page = pages.first { return docsText("delete.titleOne", ["title": page.title]) }
    return docsText("delete.titleItems", ["items": items])
  }

  func confirm(final: Bool) -> String {
    if final { return docsText("delete.everything") }
    return asksTwice ? docsText("delete.continue") : docsText("action.delete")
  }

  func message(final: Bool) -> String { final ? last : first }

  private var first: String {
    guard pages.count == 1, let page = pages.first else {
      return docsText("delete.askItems", ["items": items]) + " " + docsText("delete.uploadsNotice")
    }
    let shares = page.value["shareCount"].count
    let shared = shares > 0 ? " " + docsCount("delete.shared", shares) : ""
    return ask(page) + " " + consequence(page) + shared
  }

  private var last: String {
    let what: String
    if pages.count > 1 {
      what = docsText("delete.finalItems", ["items": items])
    } else if let page = pages.first, let count = folderCount, count > 0 {
      what = docsCount("delete.finalFolderCount", count).replacingOccurrences(of: "{{title}}", with: page.title)
    } else {
      what = docsText("delete.finalFolderUncounted", ["title": pages.first?.title ?? ""])
    }
    return what + " " + docsText("delete.finalUndo")
  }

  private func ask(_ page: DocsPage) -> String {
    switch page.kind {
    case "folder": return docsText("delete.askFolder")
    case "document": return docsText("delete.askDocument")
    case "spreadsheet": return docsText("delete.askSpreadsheet")
    default: return docsText("delete.askFile")
    }
  }

  private func consequence(_ page: DocsPage) -> String {
    if page.kind == "document" || page.kind == "spreadsheet" { return docsText("delete.documentBody") }
    guard page.kind == "folder" else { return docsText("delete.fileBody") }
    guard let count = folderCount else {
      return docsText("delete.folderUncounted") + " " + docsText("delete.folderUploads")
    }
    if count == 0 { return docsText("delete.folderEmpty") }
    return docsCount("delete.folderContains", count) + " " + docsText("delete.folderUploads")
  }
}
