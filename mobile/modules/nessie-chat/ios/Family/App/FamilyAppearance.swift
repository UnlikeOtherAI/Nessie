import NessieUI
import SwiftUI
import UIKit

/// The family's own colours (`:root[data-shell='family']` in `admin/src/styles.css`,
/// docs/standards/family-shell.md): warm paper with white cards by day, and their dark pair.
/// A child's view takes a sunnier paper. Screens never name a colour; they read the theme.
enum FamilyAppearance {
  static func values(dark: Bool, child: Bool, language: String) -> [String: String] {
    var values: [String: String]
    if dark {
      values = [
        "surface": "#12161f", "card": "#1b2130", "text": "#f3efe7", "textMuted": "#9aa3b5",
        "divider": "#2a3142", "controlSurface": "#232a3a", "accent": "#5b9dff", "onAccent": "#0b172a",
        "contentAccent": "#5b9dff", "contentOnAccent": "#0b172a", "link": "#5b9dff",
        "contentSelection": "#17304f", "success": "#2fd3aa", "danger": "#ff6a6a",
      ]
    } else {
      values = [
        "surface": child ? "#fff0c9" : "#fff7ec", "card": "#ffffff", "text": "#0b172a", "textMuted": "#5d6779",
        "divider": child ? "#f3d28a" : "#f0e2cc", "controlSurface": "#f3f5f9", "accent": "#0266fa",
        "onAccent": "#ffffff", "contentAccent": "#0266fa", "contentOnAccent": "#ffffff", "link": "#0149b8",
        "contentSelection": "#e3f1ff", "success": "#06bc90", "danger": "#c62828",
      ]
    }
    // One paper from the status bar to the home indicator: the bars are the page's own colour.
    values["rail"] = values["surface"]
    values["railInk"] = values["text"]
    values["list"] = values["surface"]
    values["ink"] = values["text"]
    values["muted"] = values["textMuted"]
    values["clearance"] = "0"
    values["language"] = language
    return values
  }

  /// One navigation bar for every screen: the paper, with no line under it.
  static func dress(_ bar: UINavigationBar, palette: ChatPalette) {
    let appearance = UINavigationBarAppearance()
    appearance.configureWithOpaqueBackground()
    appearance.backgroundColor = UIColor(palette.rail)
    appearance.shadowColor = .clear
    appearance.titleTextAttributes = [.foregroundColor: UIColor(palette.railInk)]
    appearance.largeTitleTextAttributes = [.foregroundColor: UIColor(palette.railInk)]
    bar.standardAppearance = appearance
    bar.scrollEdgeAppearance = appearance
    bar.compactAppearance = appearance
    bar.tintColor = UIColor(palette.link)
    bar.overrideUserInterfaceStyle = palette.railScheme == .dark ? .dark : .light
  }
}

extension ChatPalette {
  /// The design system in the family's colours: a paper page, white cards, the family's blue.
  var familyTheme: NessieTheme {
    var theme = conversationTheme
    let card = color("card", default: surface)
    for scope in [\NessieTheme.content, \NessieTheme.navigation, \NessieTheme.bar] {
      theme[keyPath: scope].surface = card
      theme[keyPath: scope].surfaceSunken = surface
      theme[keyPath: scope].surfaceRaised = controlSurface
      theme[keyPath: scope].ink = text
      theme[keyPath: scope].inkMuted = textMuted
      theme[keyPath: scope].inkSubtle = textMuted
      theme[keyPath: scope].divider = divider
      theme[keyPath: scope].border = divider
      theme[keyPath: scope].accent = contentAccent
      theme[keyPath: scope].onAccent = contentOnAccent
      theme[keyPath: scope].accentSoft = contentSelection
      theme[keyPath: scope].link = link
      theme[keyPath: scope].success = color("success", default: theme.content.success)
      theme[keyPath: scope].scheme = contentScheme
    }
    // The bars sit on the paper itself.
    theme.bar.surface = surface
    theme.navigation.surface = surface
    return theme
  }
}

extension View {
  /// Gives a family screen the family's colours and the app's words for the shared controls.
  func familyAppearance(_ palette: ChatPalette) -> some View {
    environment(\.nessieStrings, palette.conversationStrings).nessieTheme(palette.familyTheme)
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

  /// A helper's portrait; nil for a helper the family made up, which shows its initials.
  static func helper(_ key: String) -> Image? {
    guard helpers.contains(key) else { return nil }
    return image("helper-" + key).map(Image.init(uiImage:))
  }

  static var mark: Image? { image("mark").map(Image.init(uiImage:)) }
}
