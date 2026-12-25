import Foundation

/// Document edits preserve every untouched field, including the source of copied values.
extension ChatValue {
  var documentJSON: Any {
    switch self {
    case .null: return NSNull()
    case .object(let object): return object.mapValues(\.documentJSON)
    case .array(let rows): return rows.map(\.documentJSON)
    case .string(let string): return string
    case .flag(let value): return value
    case .number(let number): return number
    }
  }

  var documentFields: [String: ChatValue] {
    if case .object(let fields) = self { return fields }
    return [:]
  }

  func atField(_ path: String) -> Self {
    path.split(separator: ".").reduce(self) { value, key in
      guard let index = Int(key) else { return value[String(key)] }
      return value.items.indices.contains(index) ? value.items[index] : .null
    }
  }

  func settingField(_ path: String, _ value: Self?) -> Self {
    let parts = path.split(separator: ".", maxSplits: 1)
    guard let key = parts.first else { return value ?? .null }
    if let index = Int(key), (0...1000).contains(index) {
      var rows = items
      while rows.count <= index { rows.append(.null) }
      rows[index] = parts.count == 1 ? value ?? .null : rows[index].settingField(String(parts[1]), value)
      return .array(rows)
    }
    var fields = documentFields
    let name = String(key)
    fields[name] = parts.count == 1 ? value : self[name].settingField(String(parts[1]), value)
    return .object(fields)
  }

  func documentData() throws -> Data {
    try JSONSerialization.data(withJSONObject: documentJSON, options: .sortedKeys)
  }

  static func entered(_ value: Self) -> Self {
    .object(["value": value, "source": .object(["kind": .string("entered")])])
  }

  static func reference(_ fields: [String: String]) -> Self { .object(fields.mapValues(Self.string)) }
}
