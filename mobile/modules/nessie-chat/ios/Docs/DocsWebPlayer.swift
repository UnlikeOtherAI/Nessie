import NessieUI
import UIKit

/// What an HTML file is drawn from. A change to any of it draws the page again.
struct DocsWebRequest: Equatable {
  let source: String
  let width: CGFloat
  let height: CGFloat
  /// How much larger than usual this person has their letters.
  let scale: CGFloat
  /// Asks again after a failure.
  let attempt: Int
  /// Somebody is writing the page and this is how far they are.
  var isDraft = false
}

private struct DocsWebDrawing: Decodable, Sendable {
  /// Files whose words are needed before there is anything to draw.
  let wants: [String]
  let document: NessieDrawnDocument?
  let complete: Bool?
  let blank: Bool?
}

private struct DocsWebTurn: Decodable, Sendable {
  let document: NessieDrawnDocument?
  let reach: String?
  let page: String?
}

/// An HTML file on screen. The app's JavaScript reads the markup; this half fetches what the page uses from its own
/// space, with this person's own access, and Nessie's stock pictures from the installed web app. Nothing else is
/// fetched, whatever the page names.
@MainActor final class DocsWebPlayer: ObservableObject {
  @Published private(set) var document: NessieDrawnDocument?
  @Published private(set) var pictures: [String: UIImage] = [:]
  @Published private(set) var reach: NessieDrawnReach?
  /// False when the page is longer than what is drawn.
  @Published private(set) var isWhole = true
  /// Nothing stands on the page yet.
  @Published private(set) var isBlank = false
  @Published private(set) var failed = false

  /// The largest file a page may use, as on the web.
  private static let most = 8 * 1024 * 1024
  private static let file = "nessie-file:"
  private static let stock = "nessie-stock:"

  private let api: ChatAPI
  private let screen = UUID().uuidString
  private var files: [String: DocsPage] = [:]
  private var loaded: [String: UIImage] = [:]
  private let newest = DocsNewest<(DocsWebRequest, DocsPage)>()

  init(api: ChatAPI) { self.api = api }

  func draw(_ request: DocsWebRequest, page: DocsPage) {
    newest.ask((request, page)) { [weak self] in await self?.read($0.0, page: $0.1) }
  }

  private func read(_ request: DocsWebRequest, page: DocsPage) async {
    // What is beside the page does not change while it is written.
    if !request.isDraft || files.isEmpty { await findFiles(beside: page) }
    do {
      var view = try await DrawingReader.ask(opening(request, page), for: DocsWebDrawing.self)
      while let wants = view?.wants, !wants.isEmpty {
        let texts = await words(of: wants)
        view = try await DrawingReader.ask(
          ["screen": screen, "action": "giveTexts", "texts": texts], for: DocsWebDrawing.self)
      }
      // A page that is written anew begins with nothing: the one before it stays until there is something to see.
      if request.isDraft, view?.blank == true, document != nil, !isBlank { return }
      failed = view?.document == nil
      guard let next = view?.document else { return }
      show(next)
      isWhole = view?.complete != false
      isBlank = view?.blank == true
      await loadPictures(of: next)
    } catch {
      failed = true
    }
  }

  /// Answers the page of the space that a link leads to.
  func act(_ name: String) async -> String? {
    guard let found = try? await DrawingReader.ask(
      ["screen": screen, "action": "act", "name": name], for: DocsWebTurn.self) else { return nil }
    if let next = found.document { show(next) }
    if let place = found.reach { reach = NessieDrawnReach(place, turn: (reach?.turn ?? 0) + 1) }
    return found.page
  }

  /// The drawing leaves the screen: the next one starts at its top.
  func rest() { reach = nil }

  private func opening(_ request: DocsWebRequest, _ page: DocsPage) -> [String: Any] {
    let listed = files.values.map { file -> [String: Any] in
      var entry: [String: Any] = [
        "id": file.id, "title": file.title, "file": file.kind == "file", "version": Self.version(file)
      ]
      if let parent = file.parentID { entry["parent"] = parent }
      return entry
    }
    return [
      "screen": screen, "action": "openHtml", "source": request.source, "id": page.id, "files": listed,
      "width": Double(request.width), "height": Double(request.height), "scale": Double(request.scale)
    ]
  }

  private func show(_ next: NessieDrawnDocument) {
    document = next
    let written = DrawingPictures.written(next)
    pictures = written.merging(kept(for: next)) { mine, _ in mine }
  }

  // MARK: Files of the space

  private static func version(_ page: DocsPage) -> String { DocsVersion.shown(of: page)?.file.key ?? "" }

  private func findFiles(beside page: DocsPage) async {
    do {
      let pages = try await DocsAPI.pages(api, spaceID: page.spaceID)
      files = Dictionary(pages.map { ($0.id, $0) }) { first, _ in first }
    } catch {
      // Somebody the one file was shared with cannot list its space. The page is drawn without its neighbours.
      NSLog("Docs: the files beside this one were not read: %@", error.localizedDescription)
    }
    files[page.id] = page
  }

  private func bytes(of id: String) async -> Data? {
    guard let page = files[id], let version = DocsVersion.shown(of: page), (Int(page.sizeBytes) ?? 0) <= Self.most
    else { return nil }
    return try? await DocsAPI.bytes(api, page: page, version: version)
  }

  /// The words of stylesheets and drawings; null for one that could not be read.
  private func words(of ids: [String]) async -> [String: Any] {
    var found: [String: Any] = [:]
    for id in ids {
      let text = await bytes(of: id).flatMap { String(bytes: $0, encoding: .utf8) }
      found[id] = text.map { $0 as Any } ?? NSNull()
    }
    return found
  }

  // MARK: Pictures

  /// What a picture is kept under: a file of the space by the version it is of.
  private func key(_ name: String) -> String {
    guard name.hasPrefix(Self.file) else { return name }
    return name + ":" + (files[String(name.dropFirst(Self.file.count))].map(Self.version) ?? "")
  }

  private func kept(for document: NessieDrawnDocument) -> [String: UIImage] {
    var found: [String: UIImage] = [:]
    for name in document.pictures { found[name] = loaded[key(name)] }
    return found
  }

  private func loadPictures(of document: NessieDrawnDocument) async {
    let missing = document.pictures.filter {
      ($0.hasPrefix(Self.file) || $0.hasPrefix(Self.stock)) && loaded[key($0)] == nil
    }
    guard !missing.isEmpty else { return }
    await withTaskGroup(of: Void.self) { jobs in
      for name in missing { jobs.addTask { await self.loadPicture(name) } }
      await jobs.waitForAll()
    }
    // One new layout for all of them, over whatever has been unfolded meanwhile.
    if let now = self.document { show(now) }
  }

  private func loadPicture(_ name: String) async {
    if name.hasPrefix(Self.stock) {
      let image = await NewsletterPictures.full(stock: String(name.dropFirst(Self.stock.count)), api: api)
      if let image { loaded[key(name)] = image }
      return
    }
    guard let bytes = await bytes(of: String(name.dropFirst(Self.file.count))) else { return }
    let image = await Task.detached(priority: .userInitiated) { DrawingPictures.decoded(bytes) }.value
    if let image { loaded[key(name)] = image }
  }

  deinit {
    let screen = screen
    Task { @MainActor in DrawingReader.leave(screen) }
  }
}
