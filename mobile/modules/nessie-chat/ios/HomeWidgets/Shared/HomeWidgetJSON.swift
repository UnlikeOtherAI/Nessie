import Foundation

/// A piece of a stored document. A design outlives the app that made it, so what this app does not know is left out
/// instead of refused.
struct HomeWidgetJSON {
  let raw: Any?

  init(_ raw: Any?) { self.raw = raw is NSNull ? nil : raw }

  init?(data: Data) {
    guard let raw = try? JSONSerialization.jsonObject(with: data) else { return nil }
    self.init(raw)
  }

  subscript(key: String) -> HomeWidgetJSON { HomeWidgetJSON((raw as? [String: Any])?[key]) }

  var exists: Bool { raw != nil }
  var text: String? { raw as? String }
  var items: [HomeWidgetJSON] { (raw as? [Any] ?? []).map { HomeWidgetJSON($0) } }
  var fields: [String: HomeWidgetJSON] { (raw as? [String: Any] ?? [:]).mapValues { HomeWidgetJSON($0) } }
  /// JSON's own true and false. A number is not one, though Foundation reads both as `NSNumber`.
  var flag: Bool? { isFlag ? (raw as? NSNumber)?.boolValue : nil }
  var number: Double? { isFlag ? nil : (raw as? NSNumber)?.doubleValue }
  var length: CGFloat? { number.map { CGFloat($0) } }
  var data: Data? { raw.flatMap { JSONSerialization.isValidJSONObject($0) ? $0 : nil }
    .flatMap { try? JSONSerialization.data(withJSONObject: $0, options: [.sortedKeys]) } }

  private var isFlag: Bool { (raw as? NSNumber).map { CFGetTypeID($0) == CFBooleanGetTypeID() } ?? false }
}
