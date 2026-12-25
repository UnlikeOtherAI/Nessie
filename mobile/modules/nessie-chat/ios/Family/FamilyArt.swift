import NessieUI
import SwiftUI
import UIKit

/// The family's own pictures, shipped with the app (`admin/public/family`) so none is fetched:
/// the helpers' portraits, the portraits a person may take as their picture and the mark.
enum FamilyArt {
  static let avatars = (1...12).map { String(format: "family-avatar-%02d", $0) }

  static func url(_ name: String) -> URL? {
    nativeStrings.url(forResource: name, withExtension: "webp")
  }

  static func image(_ name: String) -> UIImage? {
    url(name).flatMap { UIImage(contentsOfFile: $0.path) }
  }

  /// A helper's portrait, for Nessie or one of the family's own helpers.
  static func helper(_ key: String) -> Image? {
    image("family-helper-" + key).map { Image(uiImage: $0) }
  }

  static func nessieAvatar(_ name: String, size: NessieAvatarSize = .md) -> NessieAvatar {
    NessieAvatar(name: name, image: helper("nessie"), icon: .sparkles, size: size)
  }
}

extension FamilyHelper {
  func avatar(size: NessieAvatarSize = .md) -> NessieAvatar {
    NessieAvatar(
      name: agent["name"].text, image: recruitKey.flatMap(FamilyArt.helper), icon: .bot, size: size)
  }
}
