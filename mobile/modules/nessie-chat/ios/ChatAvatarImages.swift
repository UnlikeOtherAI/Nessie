import ImageIO
import UIKit

/// UOA serves generated artwork as SVG, which `AvatarVector` draws. Photos use ImageIO thumbnail
/// downsampling so full-res images never sit in memory.
@MainActor
enum ChatAvatarImages {
  private static let cache: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 64
    cache.totalCostLimit = 4 * 1024 * 1024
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
  private static let memoryObserver: [NSObjectProtocol] = [
    NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
    ) { _ in
      Task { @MainActor in clearCache() }
    },
    NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
    ) { _ in
      Task { @MainActor in clearCache() }
    },
  ]

  static func clearCache() {
    cache.removeAllObjects()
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
      guard let image = decode(data, type) else { return nil }
      if versioned { cache.setObject(image, forKey: source as NSString, cost: pixelCost(image)) }
      return image
    }
    return decode(data, type)
  }

  nonisolated static func decode(_ data: Data, _ type: String) -> UIImage? {
    guard type == "image/svg+xml" else { return downsample(data, maxPixelSize: 144) }
    return AvatarVector.image(data, side: 144).map { UIImage(cgImage: $0) }
  }
}
