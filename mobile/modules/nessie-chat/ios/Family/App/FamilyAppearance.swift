import NessieFamilyUI
import NessieUI
import SwiftUI
import UIKit

/// The family's own design (`packages/family-ui`), as the app's screens receive it. Screens never
/// name a colour; they read the design system.
extension ChatPalette {
  var famPalette: FamPalette { contentScheme == .dark ? .night : .day }
  /// Who is looking.
  var famView: FamView { FamView(rawValue: values["view"] ?? "") ?? .grownUp }

  /// Draws the family's design everywhere this palette goes, each person in their own colour. The
  /// app names who is looking (`view`) and everybody's colour (`people`) in the family app alone.
  func dressFamily() {
    guard values["view"] != nil else { return }
    let named = try? JSONDecoder().decode([String: String].self, from: Data((values["people"] ?? "{}").utf8))
    let palette = famPalette
    let inks = (named ?? [:]).mapValues { (FamPersonColour(rawValue: $0) ?? .family).ink(palette) }
    let theme = palette.theme(people: inks)
    if theme != self.theme { self.theme = theme }
  }
}

extension View {
  /// Gives a family screen the family's design and the app's words for the shared controls.
  func familyAppearance(_ palette: ChatPalette) -> some View {
    environment(\.nessieStrings, palette.conversationStrings)
      .environment(\.famHasLongTimes, FamilyDay.hasLongTimes)
      .famAppearance(palette.famPalette, view: palette.famView, people: palette.theme?.look.people ?? [:])
  }
}

/// The family's pictures, shipped in the app: helper portraits, the picture choices on Me and
/// Nessie's mark. Copied from the web's own files by `node interface/family-art.mjs`.
enum FamilyArt {
  /// The helpers a family can have, by the key their listing carries (`recruitKey`).
  static let helpers = ["nessie", "digit", "lingo", "atom", "sage", "coach", "basil", "tick", "clip", "atlas"]
  static let avatars = (1...12).map { String(format: "avatar-%02d", $0) }

  private static let cache: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 24
    cache.totalCostLimit = 4 * 1024 * 1024
    return cache
  }()

  static func clearCache() {
    cache.removeAllObjects()
  }

  static func image(_ name: String) -> UIImage? {
    if let known = cache.object(forKey: name as NSString) { return known }
    guard let url = nativeStrings.url(forResource: name, withExtension: "webp"),
      let image = ChatAvatarImages.downsample(url: url, maxPixelSize: 512)
    else { return nil }
    cache.setObject(image, forKey: name as NSString, cost: ChatAvatarImages.pixelCost(image))
    return image
  }

  /// A helper's portrait; nil for a helper the family made up, which shows a plain sign.
  static func helper(_ key: String) -> Image? {
    guard helpers.contains(key) else { return nil }
    return image("helper-" + key).map(Image.init(uiImage:))
  }

  static var mark: Image? { image("mark").map(Image.init(uiImage:)) }
}
