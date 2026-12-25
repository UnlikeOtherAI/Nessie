import Foundation

/// Localized text from `FamilyHousehold.xcstrings`, the wording of the Notes, Safe, Parents, Plan
/// and Setup screens (`node mobile/test/family-native/household-strings.mjs`).
func familyHouseText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "FamilyHousehold")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// A counted line (`key_one`, `key_few`, `key_other`), in the reader's language.
func familyHouseCount(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  let form = count == 1 ? "one" : language == "cs" && (2...4).contains(count) ? "few" : "other"
  var filled = values
  filled["count"] = String(count)
  let text = familyHouseText(key + "_" + form, filled)
  return text == key + "_" + form ? familyHouseText(key + "_other", filled) : text
}

/// A person's name as the family screens draw it (`userDisplayLabel` on the web).
func familyHouseName(_ name: String) -> String {
  name.isEmpty ? familyHouseText("common.unknownUser") : name
}
