import NessieFamilyUI
import NessieUI
import SwiftUI
import UIKit

/// The family's own design (`packages/family-ui`): its colours by day and by night, and its shape.
/// Screens never name a colour; they read the design system.
enum FamilyAppearance {
  private static func css(_ colour: Color) -> String {
    var red: CGFloat = 0
    var green: CGFloat = 0
    var blue: CGFloat = 0
    UIColor(colour).getRed(&red, green: &green, blue: &blue, alpha: nil)
    return String(format: "#%02x%02x%02x", Int((red * 255).rounded()), Int((green * 255).rounded()),
      Int((blue * 255).rounded()))
  }

  /// The same colours by the names the app's conversation reads.
  static func values(dark: Bool, view: FamView, language: String) -> [String: String] {
    let palette = dark ? FamPalette.night : .day
    let page = css(palette.page)
    let ink = css(palette.ink)
    let muted = css(palette.inkMuted)
    let action = css(palette.action)
    let onAction = css(palette.onAction)
    return [
      "surface": page, "rail": page, "list": page, "text": ink, "ink": ink, "railInk": ink, "textMuted": muted,
      "muted": muted, "divider": css(palette.line), "controlSurface": css(palette.surface),
      "controlPressed": css(palette.pressed), "accent": action, "onAccent": onAction, "contentAccent": action,
      "contentOnAccent": onAction, "link": css(palette.link), "contentSelection": css(palette.actionSoft),
      "selection": css(palette.actionSoft), "success": css(palette.good), "warning": css(palette.alert),
      "danger": css(palette.danger), "clearance": "0", "language": language, "view": view.rawValue
    ]
  }

  /// One navigation bar for every screen: the page's own ground, with no line under it.
  static func dress(_ bar: UINavigationBar, palette: ChatPalette) {
    let appearance = UINavigationBarAppearance()
    appearance.configureWithOpaqueBackground()
    appearance.backgroundColor = UIColor(palette.rail)
    appearance.shadowColor = .clear
    appearance.titleTextAttributes = [.foregroundColor: UIColor(palette.railInk)]
    bar.standardAppearance = appearance
    bar.scrollEdgeAppearance = appearance
    bar.compactAppearance = appearance
    bar.tintColor = UIColor(palette.link)
    bar.overrideUserInterfaceStyle = palette.railScheme == .dark ? .dark : .light
  }
}

extension ChatPalette {
  var famPalette: FamPalette { contentScheme == .dark ? .night : .day }
  /// Who is looking.
  var famView: FamView { FamView(rawValue: values["view"] ?? "") ?? .grownUp }

  /// Draws the family's design everywhere this palette goes, each person in their own colour.
  func dressFamily(_ people: [String: FamPersonColour]) {
    let palette = famPalette
    let theme = palette.theme(people: people.mapValues { $0.ink(palette) })
    if theme != self.theme { self.theme = theme }
  }
}

extension FamilyViewer.Presentation {
  var view: FamView {
    switch self {
    case .grownUp: return .grownUp
    case .child: return .child
    case .young: return .young
    }
  }
}

extension View {
  /// Gives a family screen the family's design and the app's words for the shared controls.
  func familyAppearance(_ palette: ChatPalette) -> some View {
    environment(\.nessieStrings, palette.conversationStrings)
      .famAppearance(palette.famPalette, view: palette.famView, people: palette.theme?.look.people ?? [:])
  }
}

/// The family's pictures, shipped in the app: helper portraits, the picture choices on Me and
/// Nessie's mark. Copied from the web's own files by `node interface/family-art.mjs`.
enum FamilyArt {
  /// The helpers a family can have, by the key their listing carries (`recruitKey`).
  static let helpers = ["nessie", "digit", "lingo", "atom", "sage", "coach", "basil", "tick", "clip", "atlas"]
  static let avatars = (1...12).map { String(format: "avatar-%02d", $0) }

  private static let cache = NSCache<NSString, UIImage>()

  static func image(_ name: String) -> UIImage? {
    if let known = cache.object(forKey: name as NSString) { return known }
    guard let path = nativeStrings.path(forResource: name, ofType: "webp"),
      let image = UIImage(contentsOfFile: path)
    else { return nil }
    cache.setObject(image, forKey: name as NSString)
    return image
  }

  /// A helper's portrait; nil for a helper the family made up, which shows a plain sign.
  static func helper(_ key: String) -> Image? {
    guard helpers.contains(key) else { return nil }
    return image("helper-" + key).map(Image.init(uiImage:))
  }

  static var mark: Image? { image("mark").map(Image.init(uiImage:)) }
}
