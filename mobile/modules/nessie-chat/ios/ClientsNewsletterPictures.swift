import ImageIO
import UIKit

/// The pictures an email's drawing asks for, by the names `emailCanvas` gives them. The team's own come from its
/// Documents with the reader's own access; Nessie's artwork and what a sent email published are read without it.
@MainActor
final class NewsletterPictures {
  enum Size: Int {
    /// Enough for an email across a tablet, and for a drawing of one in a list.
    case full = 1200, small = 320
  }

  private struct Place {
    var url: URL?
    /// A path of the team's API, read as the person.
    var path: String?
    var limit = 25 * 1024 * 1024
    var isMark = false
  }

  private weak var store: NewsletterStore?
  private var grant: ClientsGrant?
  private var reading: [String: Task<UIImage?, Never>] = [:]
  private var files: Task<[ChatValue], Never>?
  private let memory: NSCache<NSString, UIImage> = {
    let memory = NSCache<NSString, UIImage>()
    memory.countLimit = 24
    memory.totalCostLimit = 8 * 1024 * 1024
    return memory
  }()
  private var memoryObservers: [NSObjectProtocol] = []
  /// The team has no logo: every email drawn for it has its name instead.
  private(set) var hasNoLogo = false

  init(_ store: NewsletterStore) {
    self.store = store
    memoryObservers = [
      NotificationCenter.default.addObserver(
        forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
      ) { [weak self] _ in Task { @MainActor in self?.clearCache() } },
      NotificationCenter.default.addObserver(
        forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
      ) { [weak self] _ in Task { @MainActor in self?.clearCache() } },
    ]
  }

  deinit {
    for observer in memoryObservers { NotificationCenter.default.removeObserver(observer) }
  }

  func clearCache() {
    memory.removeAllObjects()
  }

  /// Hands over each picture as it arrives; nil is one that cannot be had now.
  func read(
    _ sources: [String], size: Size, sent: ChatValue, each: @escaping @MainActor (String, UIImage?) -> Void
  ) async {
    await withTaskGroup(of: Void.self) { group in
      for source in sources {
        group.addTask { @MainActor in
          let image = await self.read(source, size: size, sent: sent)
          if !Task.isCancelled { each(source, image) }
        }
      }
    }
  }

  private func read(_ source: String, size: Size, sent: ChatValue) async -> UIImage? {
    guard let api = store?.api else { return nil }
    let grant = ClientsGrant(api)
    if self.grant != grant { forget(grant) }
    guard let place = await place(of: source, size: size, sent: sent), self.grant == grant else { return nil }
    let name = (place.path ?? place.url?.absoluteString ?? "") + "@\(size.rawValue)"
    if let image = memory.object(forKey: name as NSString) { return image }
    if let task = reading[name] { return await task.value }
    let isLogo = source == "logo"
    let task = Task { () -> UIImage? in
      do {
        if let path = place.path { return await Self.decoded(try await api.bytes(path), size) }
        guard let url = place.url else { return nil }
        return try await Self.download(url, limit: place.limit, isMark: place.isMark, size)
      } catch {
        if isLogo && self.grant == grant && (error as? ChatFailure)?.status == 404 { self.hasNoLogo = true }
        return nil
      }
    }
    reading[name] = task
    let image = await task.value
    guard self.grant == grant else { return nil }
    reading[name] = nil
    if let image, let pixels = image.cgImage {
      memory.setObject(image, forKey: name as NSString, cost: pixels.bytesPerRow * pixels.height)
    }
    return image
  }

  private func forget(_ grant: ClientsGrant) {
    self.grant = grant
    reading = [:]
    files = nil
    hasNoLogo = false
    memory.removeAllObjects()
  }

  /// A tile's picture of one of the team's files; nothing when it cannot be read.
  static func tile(page: ChatValue, api: ChatAPI) async -> UIImage? {
    let version = page["latestVersion"].id
    guard let size = Int(page["sizeBytes"].text), size <= 25 * 1024 * 1024, UUID(uuidString: version) != nil,
          let bytes = try? await api.bytes("/api/v1/knowledge/pages/" + page.id + "/versions/" + version + "/download")
    else { return nil }
    return await decoded(bytes, .small)
  }

  /// A tile's picture of one of Nessie's stock pictures.
  static func tile(stock: String, api: ChatAPI) async -> UIImage? {
    try? await download(stock: stock, .small, api: api)
  }

  /// One of Nessie's stock pictures, for a web page of the team that shows it.
  static func full(stock: String, api: ChatAPI) async -> UIImage? {
    try? await download(stock: stock, .full, api: api)
  }

  /// From the installed admin's public artwork.
  private static func download(stock: String, _ size: Size, api: ChatAPI) async throws -> UIImage? {
    guard let url = address(stock: stock, size, api: api) else { return nil }
    return try await download(url, limit: 25 * 1024 * 1024, isMark: false, size)
  }

  private static func address(stock: String, _ size: Size, api: ChatAPI) -> URL? {
    guard stock.range(of: #"^[a-z]+/[a-z]+-[0-9]+$"#, options: .regularExpression) != nil, let origin = api.adminOrigin
    else { return nil }
    let name = size == .small ? stock.replacingOccurrences(of: "/", with: "/thumb/") : stock
    return URL(string: "/newsletter-stock/" + name + ".jpg", relativeTo: origin)?.absoluteURL
  }

  private func place(of source: String, size: Size, sent: ChatValue) async -> Place? {
    guard let api = store?.api else { return nil }
    if source == "logo" {
      if sent != .null { return Place(url: snapshot(sent["logoUrl"].text, api)) }
      return Place(path: "/api/v1/identity/team/avatar")
    }
    let parts = source.split(separator: ":", maxSplits: 1).map(String.init)
    guard parts.count == 2 else { return nil }
    switch parts[0] {
    case "stock":
      return Self.address(stock: parts[1], size, api: api).map { Place(url: $0) }
    case "social":
      guard matches(parts[1], "^[a-z-]+/[a-z0-9-]+$"), let origin = api.adminOrigin else { return nil }
      let url = URL(string: "/newsletter-social/" + parts[1] + ".png", relativeTo: origin)?.absoluteURL
      return Place(url: url, limit: 64 * 1024, isMark: true)
    case "picture":
      guard UUID(uuidString: parts[1]) != nil else { return nil }
      if sent != .null { return Place(url: snapshot(sent["pictures"][parts[1]].text, api)) }
      guard let file = await teamFiles().first(where: { $0.id == parts[1] }),
            let bytes = Int(file["sizeBytes"].text), bytes <= 25 * 1024 * 1024,
            UUID(uuidString: file["latestVersion"].id) != nil else { return nil }
      return Place(path: "/api/v1/knowledge/pages/" + parts[1] + "/versions/" + file["latestVersion"].id + "/download")
    default: return nil
    }
  }

  /// What is in the team's pictures folder: as the page read it, or read here where the page has no use for the list.
  private func teamFiles() async -> [ChatValue] {
    guard let store else { return [] }
    if let listed = store.records["pictures"] { return listed.items }
    if let files { return await files.value }
    let task = Task { () -> [ChatValue] in
      do {
        var next: [String: ChatValue] = [:]
        if let settings = store.records["settings"] { next["settings"] = settings } else {
          next["settings"] = try await store.api.get(newsletterAPI + "/settings")
        }
        try await store.addPictures(store.api, to: &next)
        return next["pictures"]?.items ?? []
      } catch {
        // Read again for the next picture: this one stays a frame.
        self.files = nil
        return []
      }
    }
    files = task
    return await task.value
  }

  private func snapshot(_ value: String, _ api: ChatAPI) -> URL? {
    guard let path = URLComponents(string: value)?.path,
          matches(path, #"^/api/newsletter/assets/[a-zA-Z0-9._-]+$"#) else { return nil }
    return URL(string: path, relativeTo: api.endpoint)?.absoluteURL
  }

  private func matches(_ text: String, _ pattern: String) -> Bool {
    text.range(of: pattern, options: .regularExpression) != nil
  }

  private nonisolated static func download(
    _ url: URL, limit: Int, isMark: Bool, _ size: Size
  ) async throws -> UIImage? {
    let reader = session()
    defer { reader.finishTasksAndInvalidate() }
    let (file, response) = try await reader.download(from: url)
    defer { try? FileManager.default.removeItem(at: file) }
    guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.mimeType?.hasPrefix("image/") == true,
          let bytes = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize, (1...limit).contains(bytes) else {
      return nil
    }
    if isMark {
      guard let handle = try? FileHandle(forReadingFrom: file),
            let magic = try? handle.read(upToCount: 8),
            magic.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]) else { return nil }
    }
    return await decoded(url: file, size)
  }

  private nonisolated static func decoded(url: URL, _ size: Size) async -> UIImage? {
    ChatAvatarImages.downsample(url: url, maxPixelSize: size.rawValue)
  }

  private nonisolated static func decoded(_ data: Data, _ size: Size) async -> UIImage? {
    ChatAvatarImages.downsample(data, maxPixelSize: size.rawValue)
  }

  /// For what anybody may read: it carries no cookie and no credential, and keeps nothing.
  nonisolated static func session() -> URLSession {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.httpCookieStorage = nil
    config.urlCredentialStorage = nil
    config.urlCache = nil
    return URLSession(configuration: config, delegate: ChatRedirects(), delegateQueue: nil)
  }
}
