import Foundation
import UniformTypeIdentifiers

/// How a file is shown, decided by its name: the same names the web reads.
enum DocsFileKind {
  case markdown
  case archive
  case web
  /// An SVG file, drawn here.
  case drawing
  case other

  /// Whether an upload of this name becomes a spreadsheet, as the web's upload queue decides it. An old `.xls`
  /// cannot be read and is kept as the file it is.
  static func makesSpreadsheet(_ name: String) -> Bool {
    spreadsheetEndings.contains((name as NSString).pathExtension.lowercased())
  }

  static let spreadsheetEndings = ["xlsx", "csv", "tsv"]

  init(name: String) {
    let lower = name.lowercased()
    let ending = (lower as NSString).pathExtension
    if ["md", "markdown", "mdx"].contains(ending) {
      self = .markdown
    } else if lower.range(of: #"\.(zip|rar|tar|gz|tgz|tbz2?|txz|7z|tar\.(bz2|xz))$"#, options: .regularExpression)
      != nil {
      self = .archive
    } else if ["html", "htm", "xhtml"].contains(ending) {
      self = .web
    } else if ending == "svg" {
      self = .drawing
    } else {
      self = .other
    }
  }
}

/// A file picked on this device, copied where the app can read it for as long as it needs.
struct DocsPickedFile {
  let url: URL
  let name: String
  let mime: String

  init(copying source: URL) throws {
    let scoped = source.startAccessingSecurityScopedResource()
    defer { if scoped { source.stopAccessingSecurityScopedResource() } }
    let folder = try DocsFiles.temporaryFolder()
    let copy = folder.appendingPathComponent(source.lastPathComponent)
    try FileManager.default.copyItem(at: source, to: copy)
    url = copy
    name = source.lastPathComponent
    mime = UTType(filenameExtension: source.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
  }

  /// Words as a file of that name, ready to be uploaded.
  init(text: String, name: String) throws {
    let folder = try DocsFiles.temporaryFolder()
    url = folder.appendingPathComponent((name as NSString).lastPathComponent)
    self.name = url.lastPathComponent
    mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "text/plain"
    try Data(text.utf8).write(to: url)
  }

  func bytes() throws -> Data { try Data(contentsOf: url, options: .mappedIfSafe) }
  func discard() { DocsFiles.remove(url.deletingLastPathComponent()) }
}

enum DocsFiles {
  static func temporaryFolder() throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder
  }

  static func remove(_ folder: URL) {
    do {
      try FileManager.default.removeItem(at: folder)
    } catch {
      NSLog("Docs: a temporary folder stayed: %@", error.localizedDescription)
    }
  }

  static func size(_ bytes: String) -> String {
    guard let count = Int64(bytes) else { return "" }
    return ByteCountFormatter.string(fromByteCount: count, countStyle: .file)
  }
}

extension DocsAPI {
  private static func versionPath(_ page: DocsPage, _ version: DocsVersion) -> String {
    "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/versions/" + ClientsLink.segment(version.id)
  }

  static func downloadPath(_ page: DocsPage, _ version: DocsVersion) -> String {
    versionPath(page, version) + "/download"
  }

  /// The stored bytes of one version, written to a temporary file under the file's own name.
  static func download(_ api: ChatAPI, page: DocsPage, version: DocsVersion) async throws -> URL {
    let folder = try DocsFiles.temporaryFolder()
    let name = (page.title as NSString).lastPathComponent
    let target = folder.appendingPathComponent(["", ".", "..", "/"].contains(name) ? page.id : name)
    do {
      try await api.download(downloadPath(page, version), to: target)
    } catch {
      DocsFiles.remove(folder)
      throw error
    }
    return target
  }

  /// The stored bytes of one version, for a reader that keeps no file.
  static func bytes(_ api: ChatAPI, page: DocsPage, version: DocsVersion) async throws -> Data {
    let url = try await download(api, page: page, version: version)
    defer { DocsFiles.remove(url.deletingLastPathComponent()) }
    return try Data(contentsOf: url)
  }

  static func filesPath(spaceID: String, parentID: String?) -> String {
    let path = "/api/v1/knowledge/spaces/" + ClientsLink.segment(spaceID) + "/files"
    return parentID.map { path + "?parentPageId=" + ClientsLink.segment($0) } ?? path
  }

  @discardableResult
  static func uploadFile(_ api: ChatAPI, spaceID: String, parentID: String?, file: DocsPickedFile) async throws
    -> DocsPage {
    let made = try await api.upload(
      file.bytes(), name: file.name, mime: file.mime, path: filesPath(spaceID: spaceID, parentID: parentID))
    guard let page = DocsPage(made) else { throw ChatFailure(message: docsText("error.actionFailed")) }
    return page
  }

  /// A new version of a file, refused when somebody else added one since this one was read. An editor names the
  /// version its words were read from, so a page refreshed behind it cannot turn a conflict into an overwrite.
  /// Without `seal` the version stays open and takes this person's next saves too. Answers what was stored.
  @discardableResult
  static func uploadVersion(
    _ api: ChatAPI, page: DocsPage, file: DocsPickedFile, over read: DocsFileRevision? = nil, seal: Bool = true
  ) async throws -> DocsVersion? {
    var fields = ["version": seal ? "true" : "false"]
    if let latest = read ?? page.latestVersion?.file {
      fields["baseVersionId"] = latest.id
      fields["baseDraftRevision"] = String(latest.draft)
    }
    let path = "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/file-version"
    return DocsVersion(
      try await api.upload(file.bytes(), name: file.name, mime: file.mime, path: path, fields: fields))
  }

  static func archive(_ api: ChatAPI, page: DocsPage, version: DocsVersion) async throws -> ChatValue {
    try await api.get(versionPath(page, version) + "/archive")
  }

  static func archiveEntry(_ api: ChatAPI, page: DocsPage, version: DocsVersion, name: String) async throws
    -> ChatValue {
    try await api.get(versionPath(page, version) + "/archive/entry?path=" + ClientsLink.segment(name))
  }

  static func unarchive(_ api: ChatAPI, page: DocsPage, version: DocsVersion) async throws {
    _ = try await api.get(versionPath(page, version) + "/unarchive", "POST", [:])
  }
}
