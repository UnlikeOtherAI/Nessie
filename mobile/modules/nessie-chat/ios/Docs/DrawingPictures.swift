import CryptoKit
import NessieUI
import UIKit

/// Pictures of a page made elsewhere.
enum DrawingPictures {
  /// The ones written into the page itself: their name is a `data:` address.
  static func written(_ document: NessieDrawnDocument) -> [String: UIImage] {
    var found: [String: UIImage] = [:]
    for key in document.pictures where key.hasPrefix("data:") { found[key] = decoded(key) }
    return found
  }

  /// A picture wider or higher than this is downsampled directly via ImageIO so full-res bitmaps never decode in RAM.
  private static let maxPixels = 1_280

  static func decoded(_ bytes: Data) -> UIImage? {
    ChatAvatarImages.downsample(bytes, maxPixelSize: maxPixels)
  }

  private static let cache: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 24
    cache.totalCostLimit = 8 * 1024 * 1024
    return cache
  }()

  static func clearCache() {
    cache.removeAllObjects()
  }

  private static func key(for address: String) -> NSString {
    let digest = SHA256.hash(data: Data(address.utf8))
    return digest.map { String(format: "%02x", $0) }.joined() as NSString
  }

  private static func decoded(_ address: String) -> UIImage? {
    let cacheKey = key(for: address)
    if let known = cache.object(forKey: cacheKey) { return known }
    guard let comma = address.firstIndex(of: ","),
      let bytes = Data(
        base64Encoded: String(address[address.index(after: comma)...]), options: .ignoreUnknownCharacters
      ),
      let image = decoded(bytes) else { return nil }
    cache.setObject(image, forKey: cacheKey, cost: ChatAvatarImages.pixelCost(image))
    return image
  }
}
