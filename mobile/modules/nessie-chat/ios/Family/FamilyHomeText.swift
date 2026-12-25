import Foundation

/// Localized text from `FamilyHome.xcstrings`, built by `interface/family-home-strings.mjs`.
func familyHomeText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "FamilyHome")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// A counted line (`key_one`, `key_few`, `key_other`), in the reader's language.
func familyHomeCount(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  let form = count == 1 ? "one" : language == "cs" && (2...4).contains(count) ? "few" : "other"
  var filled = values
  filled["count"] = String(count)
  let text = familyHomeText(key + "_" + form, filled)
  return text == key + "_" + form ? familyHomeText(key + "_other", filled) : text
}
