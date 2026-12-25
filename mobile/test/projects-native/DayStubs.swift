import Foundation

// The parts of the app the day helpers read the language and the clock through, as they are declared.
func localizedText(_ key: String, table: String) -> String { key }
func chatLocale() -> Locale { Locale(identifier: "en-GB") }
func chatDate(_ text: String) -> Date? {
  if let date = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(text) { return date }
  return try? Date.ISO8601FormatStyle().parse(text)
}
