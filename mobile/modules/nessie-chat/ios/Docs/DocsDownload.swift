import Foundation

/// Takes pages off the server to hand to another app: one file as it is, anything more as a ZIP of the folders.
enum DocsDownload {
  /// The web's own limits on one download.
  private static let maximumItems = 500
  private static let maximumBytes = 60 * 1_024 * 1_024

  private struct Entry {
    let page: DocsPage
    let folder: URL
  }

  static func prepare(_ api: ChatAPI, pages: [DocsPage]) async throws -> URL {
    let root = try DocsFiles.temporaryFolder()
    do {
      let tree = root.appendingPathComponent(cleanName(docsText("download.name")), isDirectory: true)
      try FileManager.default.createDirectory(at: tree, withIntermediateDirectories: true)
      let entries = try await entries(api, pages: pages, into: tree)
      var used: Set<String> = []
      var total = 0
      var single: URL?
      for entry in entries {
        try Task.checkCancellation()
        let written = try await write(api, entry: entry, used: &used)
        total += try written.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        guard total <= maximumBytes else { throw ChatFailure(message: docsText("download.limit")) }
        single = written
      }
      if pages.count == 1, pages.first?.kind != "folder", let single { return single }
      return try zip(tree, beside: root)
    } catch {
      DocsFiles.remove(root)
      throw error
    }
  }

  /// Every file the selection stands for, with the folder it belongs in. Folders are made as they are met.
  private static func entries(_ api: ChatAPI, pages: [DocsPage], into tree: URL) async throws -> [Entry] {
    var all: [String: [DocsPage]] = [:]
    var found: [Entry] = []
    var queue = pages.map { Entry(page: $0, folder: tree) }
    var seen: Set<String> = []
    var used: Set<String> = []
    while !queue.isEmpty {
      let entry = queue.removeFirst()
      guard seen.insert(entry.page.id).inserted else { continue }
      guard seen.count <= maximumItems else { throw ChatFailure(message: docsText("download.limit")) }
      guard entry.page.kind == "folder" else {
        found.append(entry)
        continue
      }
      let folder = unique(entry.folder.appendingPathComponent(cleanName(entry.page.title)), used: &used)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      if all[entry.page.spaceID] == nil {
        all[entry.page.spaceID] = try await DocsAPI.pages(api, spaceID: entry.page.spaceID)
      }
      let children = all[entry.page.spaceID, default: []].filter { $0.parentID == entry.page.id }
      queue += children.map { Entry(page: $0, folder: folder) }
    }
    return found
  }

  private static func write(_ api: ChatAPI, entry: Entry, used: inout Set<String>) async throws -> URL {
    var name = cleanName(entry.page.title)
    let base = "/api/v1/knowledge/pages/" + ClientsLink.segment(entry.page.id)
    let page = entry.page.kind == "package" ? entry.page : try await DocsAPI.page(api, id: entry.page.id)
    if page.kind == "document" {
      guard let version = DocsVersion.shown(of: page) else {
        throw ChatFailure(message: docsText("error.documentLoad"))
      }
      name += DocsHTMLReader.isRichText(version.body) ? ".html" : ".md"
      let target = unique(entry.folder.appendingPathComponent(name), used: &used)
      try Data(version.body.utf8).write(to: target, options: [.atomic, .completeFileProtection])
      return target
    }
    let path: String
    if page.kind == "package" {
      path = base + "/package/download"
      if !name.lowercased().hasSuffix(".wf.zip") { name += ".wf.zip" }
    } else {
      guard let version = page.latestVersion ?? page.publishedVersion else {
        throw ChatFailure(message: docsText("error.fileLoad"))
      }
      if page.kind == "spreadsheet" {
        path = base + "/spreadsheet/export?format=xlsx&versionId=" + ClientsLink.segment(version.id)
        name += ".xlsx"
      } else {
        path = base + "/versions/" + ClientsLink.segment(version.id) + "/download"
      }
    }
    let target = unique(entry.folder.appendingPathComponent(name), used: &used)
    try await api.download(path, to: target)
    return target
  }

  /// A title as a file name that every system accepts.
  static func cleanName(_ title: String) -> String {
    let banned = CharacterSet(charactersIn: "<>:\"/\\|?*").union(.controlCharacters)
    let safe = String(title.prefix(120)).components(separatedBy: banned).joined(separator: "_")
      .trimmingCharacters(in: CharacterSet(charactersIn: ". "))
    return safe.isEmpty ? "Document" : safe
  }

  private static func unique(_ url: URL, used: inout Set<String>) -> URL {
    var candidate = url
    var suffix = 1
    while !used.insert(candidate.path.lowercased()).inserted {
      suffix += 1
      let ending = url.pathExtension
      let base = url.deletingPathExtension().lastPathComponent + " (\(suffix))"
      candidate = url.deletingLastPathComponent().appendingPathComponent(ending.isEmpty ? base : base + "." + ending)
    }
    return candidate
  }

  /// The system zips a folder when asked for a copy of it to upload.
  private static func zip(_ folder: URL, beside root: URL) throws -> URL {
    let target = root.appendingPathComponent(folder.lastPathComponent + ".zip")
    var coordinationError: NSError?
    var copyError: Error?
    NSFileCoordinator().coordinate(readingItemAt: folder, options: .forUploading, error: &coordinationError) { url in
      do {
        try FileManager.default.copyItem(at: url, to: target)
      } catch {
        copyError = error
      }
    }
    if let failure = coordinationError ?? copyError { throw failure }
    return target
  }
}
