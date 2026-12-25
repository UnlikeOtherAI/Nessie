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

  /// A picture wider or higher than this is read smaller: no phone shows more of it.
  private static let most: CGFloat = 2_048

  static func decoded(_ bytes: Data) -> UIImage? {
    guard let image = UIImage(data: bytes), image.size.width > 0, image.size.height > 0 else { return nil }
    let factor = most / max(image.size.width, image.size.height)
    guard factor < 1 else { return image }
    return image.preparingThumbnail(
      of: CGSize(width: image.size.width * factor, height: image.size.height * factor)) ?? image
  }

  private static let cache = NSCache<NSString, UIImage>()

  private static func decoded(_ address: String) -> UIImage? {
    if let known = cache.object(forKey: address as NSString) { return known }
    guard let comma = address.firstIndex(of: ","),
      let bytes = Data(
        base64Encoded: String(address[address.index(after: comma)...]), options: .ignoreUnknownCharacters
      ),
      let image = decoded(bytes) else { return nil }
    cache.setObject(image, forKey: address as NSString)
    return image
  }
}
