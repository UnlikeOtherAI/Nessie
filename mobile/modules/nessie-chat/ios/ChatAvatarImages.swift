import ImageIO
import UIKit
import WebKit

/// UOA serves generated artwork as SVG. Decode it as an image in WebKit, with no page navigation
/// or script execution inside the SVG. Photos use ImageIO thumbnail downsampling so full-res
/// images never sit in memory.
@MainActor
enum ChatAvatarImages {
  private static let cache: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 96
    cache.totalCostLimit = 8 * 1024 * 1024
    return cache
  }()
  /// The picture each source showed last. A view draws it at once and still reads the source again.
  private static let shown: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 200
    cache.totalCostLimit = 12 * 1024 * 1024
    return cache
  }()
  private static let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.urlCredentialStorage = nil
    config.timeoutIntervalForRequest = 15
    return URLSession(configuration: config)
  }()
  private static var vectorRenderer: WKWebView?
  private static var vectorTeardownTask: Task<Void, Never>?
  private static let memoryObserver: NSObjectProtocol = NotificationCenter.default.addObserver(
    forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
  ) { _ in
    Task { @MainActor in
      clearCache()
      forgetShown()
    }
  }

  static func clearCache() {
    cache.removeAllObjects()
    teardownVectorRenderer()
  }

  static func lastShown(_ source: String) -> UIImage? { shown.object(forKey: source as NSString) }

  static func remember(_ image: UIImage?, for source: String) {
    guard let image else {
      shown.removeObject(forKey: source as NSString)
      return
    }
    _ = memoryObserver
    shown.setObject(image, forKey: source as NSString, cost: pixelCost(image))
  }

  /// Signing out takes every picture with it.
  static func forgetShown() { shown.removeAllObjects() }

  private static func teardownVectorRenderer() {
    vectorTeardownTask?.cancel()
    vectorTeardownTask = nil
    vectorRenderer?.stopLoading()
    vectorRenderer = nil
  }

  private static func acquireVectorRenderer() -> WKWebView {
    vectorTeardownTask?.cancel()
    if let existing = vectorRenderer { return existing }
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    let webView = WKWebView(frame: .zero, configuration: config)
    vectorRenderer = webView
    return webView
  }

  private static func scheduleVectorTeardown() {
    vectorTeardownTask?.cancel()
    vectorTeardownTask = Task {
      try? await Task.sleep(nanoseconds: 10_000_000_000)
      guard !Task.isCancelled else { return }
      teardownVectorRenderer()
    }
  }

  nonisolated static func downsample(_ data: Data, maxPixelSize: Int) -> UIImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { return nil }
    return downsample(source: source, maxPixelSize: maxPixelSize)
  }

  nonisolated static func downsample(url: URL, maxPixelSize: Int) -> UIImage? {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return downsample(source: source, maxPixelSize: maxPixelSize)
  }

  nonisolated private static func downsample(source: CGImageSource, maxPixelSize: Int) -> UIImage? {
    let clamped = max(1, maxPixelSize)
    guard let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: clamped
    ] as CFDictionary) else { return nil }
    return UIImage(cgImage: thumb)
  }

  nonisolated static func pixelCost(_ image: UIImage) -> Int {
    guard let cgImage = image.cgImage else {
      return Int(image.size.width * image.scale * image.size.height * image.scale * 4)
    }
    return max(1, cgImage.bytesPerRow * cgImage.height)
  }

  static func image(_ source: String) async -> UIImage? {
    guard !source.isEmpty else { return nil }
    _ = memoryObserver
    let limit = 5 * 1024 * 1024
    let data: Data
    let type: String
    if source.hasPrefix("data:image/"), let comma = source.firstIndex(of: ","),
      source.utf8.count <= 4 * ((limit + 2) / 3) + 80,
      source[..<comma].hasSuffix(";base64"),
      let decoded = Data(base64Encoded: String(source[source.index(after: comma)...])) {
      data = decoded
      type = String(source[source.index(source.startIndex, offsetBy: 5)..<comma].prefix(while: { $0 != ";" }))
    } else {
      guard let url = URL(string: source), url.user == nil, url.password == nil,
        url.scheme == "https" || (url.scheme == "http" && ["127.0.0.1", "localhost", "::1"].contains(url.host))
      else { return nil }
      // Only provider-versioned URLs are immutable. An upload can replace an unversioned URL.
      let versioned = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains {
        $0.name == "v" && $0.value?.isEmpty == false
      } == true
      if versioned, let image = cache.object(forKey: source as NSString) { return image }
      guard let (bytes, response) = try? await session.data(from: url),
        (response as? HTTPURLResponse)?.statusCode == 200, bytes.count <= limit, !Task.isCancelled
      else { return nil }
      data = bytes
      type = response.mimeType ?? ""
      guard let image = await decode(data, type) else { return nil }
      if versioned { cache.setObject(image, forKey: source as NSString, cost: pixelCost(image)) }
      return image
    }
    return await decode(data, type)
  }

  static func decode(_ data: Data, _ type: String) async -> UIImage? {
    if type != "image/svg+xml" {
      return downsample(data, maxPixelSize: 144)
    }
    let renderer = acquireVectorRenderer()
    defer { if vectorRenderer === renderer { scheduleVectorTeardown() } }
    let draw = """
      const img = new Image();
      img.src = 'data:image/svg+xml;base64,' + encoded;
      await img.decode();
      const scale = 144 / Math.max(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = canvas.toDataURL('image/png').split(',')[1];
      canvas.width = 0; canvas.height = 0;
      return out;
      """
    guard !Task.isCancelled, let png = try? await renderer.callAsyncJavaScript(draw,
      arguments: ["encoded": data.base64EncodedString()], in: nil, contentWorld: .defaultClient) as? String,
      let decoded = Data(base64Encoded: png) else { return nil }
    return downsample(decoded, maxPixelSize: 144)
  }
}
