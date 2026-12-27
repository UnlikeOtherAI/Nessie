import Foundation

/// Loads bundled JSON copy catalogues (`navigation/locales/<lang>.json`, `sign-in/locales/<lang>.json`,
/// `native-locales/<lang>.json`, `phone-keyboard-strings.json`) with exact `{{key}}` interpolation and
/// Czech/English/European pluralization. Caches only the active locale and releases unused data on trim.
@MainActor
public final class CopyStore {
  public static let shared = CopyStore()
  public static let supportedLocales = ["en-GB", "en-US", "cs", "de", "es", "fr", "it"]

  private var locale = "en-GB"
  private var navTable: JSONValue = .null
  private var signInTable: JSONValue = .null
  private var nativeTable: JSONValue = .null
  private var keyboardTable: JSONValue = .null

  private init() {
    reload(locale: Self.systemLocale())
  }

  public var currentLocale: String { locale }

  public static func normalizeLocale(_ raw: String?) -> String {
    guard let raw, !raw.isEmpty else { return "en-GB" }
    let normalized = raw.replacingOccurrences(of: "_", with: "-")
    if supportedLocales.contains(normalized) { return normalized }
    let lower = normalized.lowercased()
    if lower == "en-us" { return "en-US" }
    if lower.hasPrefix("en") { return "en-GB" }
    let base = String(lower.prefix(2))
    if supportedLocales.contains(base) { return base }
    return "en-GB"
  }

  public static func systemLocale() -> String {
    normalizeLocale(Locale.preferredLanguages.first)
  }

  public func setLocale(_ next: String) {
    let resolved = Self.normalizeLocale(next)
    guard resolved != locale || navTable.isNull else { return }
    reload(locale: resolved)
  }

  public func trimUnused() {
    keyboardTable = .null
  }

  private func reload(locale next: String) {
    locale = next
    navTable = loadJSON(subdirectory: "Locales/navigation", name: next)
      ?? loadJSON(subdirectory: "Locales/navigation", name: "en-GB") ?? .null
    signInTable = loadJSON(subdirectory: "Locales/sign-in", name: next)
      ?? loadJSON(subdirectory: "Locales/sign-in", name: "en-GB") ?? .null
    nativeTable = loadJSON(subdirectory: "Locales/native", name: next)
      ?? loadJSON(subdirectory: "Locales/native", name: "en-GB") ?? .null
    keyboardTable = .null
  }

  public func nav(_ path: String, _ values: [String: String] = [:]) -> String {
    fill(lookup(path, in: navTable), values)
  }

  public func navCount(_ path: String, count: Int) -> String {
    let forms = node(path, in: navTable)
    let category = pluralCategory(count, locale: locale)
    let template = forms[category].stringValue ?? forms["other"].stringValue ?? ""
    return fill(template, ["count": String(count)])
  }

  public func navMap(_ path: String) -> [String: String] {
    node(path, in: navTable).objectValue.compactMapValues(\.stringValue)
  }

  public func signIn(_ path: String, _ values: [String: String] = [:]) -> String {
    fill(lookup(path, in: signInTable), values)
  }

  public func native(_ path: String, _ values: [String: String] = [:]) -> String {
    fill(lookup(path, in: nativeTable), values)
  }

  public func keyboard(_ key: String, _ values: [String: String] = [:]) -> String {
    if keyboardTable.isNull {
      keyboardTable = loadJSON(subdirectory: "Locales", name: "phone-keyboard-strings") ?? .null
    }
    let short = String(locale.prefix(2))
    let root = !keyboardTable[locale].isNull ? keyboardTable[locale]
      : (!keyboardTable[short].isNull ? keyboardTable[short] : keyboardTable["en"])
    let fallback = keyboardTable["en"]
    let raw = lookup(key, in: root).isEmpty ? lookup(key, in: fallback) : lookup(key, in: root)
    return fill(raw, values)
  }

  public func fill(_ template: String, _ values: [String: String]) -> String {
    guard !values.isEmpty else { return template }
    var result = template
    for (key, value) in values {
      result = result.replacingOccurrences(of: "{{\(key)}}", with: value)
      result = result.replacingOccurrences(of: "{\(key)}", with: value)
    }
    return result
  }

  private func node(_ path: String, in root: JSONValue) -> JSONValue {
    var cursor = root
    for segment in path.split(separator: ".") {
      cursor = cursor[String(segment)]
    }
    return cursor
  }

  private func lookup(_ path: String, in root: JSONValue) -> String {
    node(path, in: root).text
  }

  private func pluralCategory(_ count: Int, locale: String) -> String {
    let absCount = abs(count)
    if locale == "cs" {
      if absCount == 1 { return "one" }
      if (2...4).contains(absCount) { return "few" }
      return "other"
    }
    return absCount == 1 ? "one" : "other"
  }

  private func loadJSON(subdirectory: String, name: String) -> JSONValue? {
    guard let url = Bundle.main.url(forResource: name, withExtension: "json", subdirectory: subdirectory),
          let data = try? Data(contentsOf: url)
    else { return nil }
    return JSONValue.decode(data)
  }
}
