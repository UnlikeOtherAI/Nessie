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

  var languageName: String {
    locale.localizedString(forIdentifier: language) ?? language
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
