import Foundation

struct ChatLocalization {
  let language: String
  let locale: Locale
  private let strings: Bundle

  init(language: String, resources: Bundle) {
    let selected = resources.localizations.contains(language) ? language : "en-GB"
    self.language = selected
    locale = Locale(identifier: selected)
    strings = resources.url(forResource: selected, withExtension: "lproj")
      .flatMap(Bundle.init(url:)) ?? resources
  }

  /// The languages the apps speak, in the order of the web's list.
  static let languages = ["en-GB", "en-US", "cs", "de", "fr", "it", "es"]

  /// A language in its own words: somebody who reads only that one has to find it.
  static func name(of language: String) -> String {
    let locale = Locale(identifier: language)
    let name = locale.localizedString(forIdentifier: language) ?? language
    return name.prefix(1).uppercased(with: locale) + name.dropFirst()
  }

  func text(_ key: String) -> String {
    strings.localizedString(forKey: key, value: key, table: "NativeChat")
  }

  /// A string from one of the Clients catalogues (`Clients/**/<table>.xcstrings`).
  func text(_ key: String, table: String) -> String {
    strings.localizedString(forKey: key, value: key, table: table)
  }

  func replies(_ count: Int) -> String {
    String(format: text("%lld replies"), locale: locale, Int64(count))
  }
}
