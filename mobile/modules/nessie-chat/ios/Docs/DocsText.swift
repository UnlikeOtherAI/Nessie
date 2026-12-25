import Foundation

/// Localized text from `Docs.xcstrings` with `{{placeholder}}` substitution.
func docsText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Docs")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// The words of a spreadsheet, from `Sheets.xcstrings`.
func sheetsText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Sheets")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

func sheetsCount(_ key: String, _ count: Int) -> String {
  sheetsText(key + "_" + docsForm(count), ["count": String(count)])
}

/// A counted line, in the form the language uses for that count.
func docsCount(_ key: String, _ count: Int) -> String {
  docsText(key + "_" + docsForm(count), ["count": String(count)])
}

private func docsForm(_ count: Int) -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  return count == 1 ? "one" : ["cs", "sk", "uk"].contains(language) && (2...4).contains(count) ? "few" : "other"
}

func docsDetails(_ parts: String?...) -> String {
  parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
}
