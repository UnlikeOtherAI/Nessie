import Foundation

/// Lightweight dynamic JSON container for API responses, menus, and localized copy files.
public enum JSONValue: Codable, Hashable, Sendable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([JSONValue])
  case object([String: JSONValue])

  public init(from decoder: Decoder) throws {
    let container = try decoder.singleValueContainer()
    if container.decodeNil() { self = .null; return }
    if let value = try? container.decode(Bool.self) { self = .bool(value); return }
    if let value = try? container.decode(Double.self) { self = .number(value); return }
    if let value = try? container.decode(String.self) { self = .string(value); return }
    if let value = try? container.decode([JSONValue].self) { self = .array(value); return }
    if let value = try? container.decode([String: JSONValue].self) { self = .object(value); return }
    self = .null
  }

  public func encode(to encoder: Encoder) throws {
    var container = encoder.singleValueContainer()
    switch self {
    case .null: try container.encodeNil()
    case .bool(let value): try container.encode(value)
    case .number(let value): try container.encode(value)
    case .string(let value): try container.encode(value)
    case .array(let value): try container.encode(value)
    case .object(let value): try container.encode(value)
    }
  }

  public subscript(_ key: String) -> JSONValue {
    if case .object(let map) = self { return map[key] ?? .null }
    return .null
  }

  public var stringValue: String? {
    if case .string(let value) = self { return value }
    return nil
  }

  public var text: String { stringValue ?? "" }

  public var boolValue: Bool? {
    if case .bool(let value) = self { return value }
    return nil
  }

  public var yes: Bool { boolValue == true }

  public var doubleValue: Double? {
    if case .number(let value) = self { return value }
    return nil
  }

  public var intValue: Int {
    switch self {
    case .number(let value) where value.isFinite: return Int(value)
    case .string(let value): return Int(value) ?? 0
    default: return 0
    }
  }

  public var arrayValue: [JSONValue] {
    if case .array(let value) = self { return value }
    return []
  }

  public var objectValue: [String: JSONValue] {
    if case .object(let value) = self { return value }
    return [:]
  }

  public var isNull: Bool {
    if case .null = self { return true }
    return false
  }

  public static func decode(_ data: Data) -> JSONValue {
    (try? JSONDecoder().decode(JSONValue.self, from: data)) ?? .null
  }

  public static func decode(_ text: String) -> JSONValue {
    decode(Data(text.utf8))
  }

  public func toAny() -> Any {
    switch self {
    case .null: return NSNull()
    case .bool(let value): return value
    case .number(let value): return value
    case .string(let value): return value
    case .array(let value): return value.map { $0.toAny() }
    case .object(let value): return value.mapValues { $0.toAny() }
    }
  }

  public static func fromAny(_ value: Any?) -> JSONValue {
    switch value {
    case nil, is NSNull: return .null
    case let number as NSNumber:
      if CFGetTypeID(number) == CFBooleanGetTypeID() { return .bool(number.boolValue) }
      return .number(number.doubleValue)
    case let string as String: return .string(string)
    case let array as [Any]: return .array(array.map(fromAny))
    case let dict as [String: Any]: return .object(dict.mapValues(fromAny))
    default: return .null
    }
  }
}

public enum JSONStringify {
  public static func encode<T: Encodable>(_ value: T) -> String {
    let encoder = JSONEncoder()
    guard let data = try? encoder.encode(value), let text = String(data: data, encoding: .utf8) else { return "{}" }
    return text
  }

  public static func object(_ dict: [String: Any]) -> String {
    guard JSONSerialization.isValidJSONObject(dict),
          let data = try? JSONSerialization.data(withJSONObject: dict),
          let text = String(data: data, encoding: .utf8)
    else { return "{}" }
    return text
  }

  public static func array(_ items: [Any]) -> String {
    guard JSONSerialization.isValidJSONObject(items),
          let data = try? JSONSerialization.data(withJSONObject: items),
          let text = String(data: data, encoding: .utf8)
    else { return "[]" }
    return text
  }
}
