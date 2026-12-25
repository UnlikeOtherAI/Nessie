import Foundation

/// Asks an expression of a value.
enum AutoJMESRun {
  static func value(_ node: AutoJMESNode, _ data: ChatValue) throws -> ChatValue {
    switch node {
    case .current: return data
    case .literal(let value): return value
    case .field(let name): return data[name]
    case .index(let index):
      guard case .array(let items) = data else { return .null }
      let at = index < 0 ? items.count + index : index
      return items.indices.contains(at) ? items[at] : .null
    case .slice(let start, let stop, let step): return slice(data, start, stop, step)
    case .then(let left, let right): return try value(right, try value(left, data))
    case .each(let left, let spread, let right): return try each(try value(left, data), spread, right)
    case .list(let nodes): return data == .null ? .null : .array(try nodes.map { try value($0, data) })
    case .hash(let pairs):
      if data == .null { return .null }
      var fields: [String: ChatValue] = [:]
      for (name, node) in pairs { fields[name] = try value(node, data) }
      return .object(fields)
    case .compare(let sign, let left, let right): return compare(sign, try value(left, data), try value(right, data))
    case .and(let left, let right):
      let first = try value(left, data)
      return try truthy(first) ? value(right, data) : first
    case .or(let left, let right):
      let first = try value(left, data)
      return try truthy(first) ? first : value(right, data)
    case .not(let inner): return .flag(!truthy(try value(inner, data)))
    case .call(let name, let arguments): return try call(name, arguments, data)
    case .reference: throw AutoJMESRefusal()
    }
  }

  private static func truthy(_ value: ChatValue) -> Bool {
    switch value {
    case .null: return false
    case .flag(let flag): return flag
    case .string(let text): return !text.isEmpty
    case .array(let items): return !items.isEmpty
    case .object(let fields): return !fields.isEmpty
    case .number: return true
    }
  }

  private static func compare(_ sign: String, _ left: ChatValue, _ right: ChatValue) -> ChatValue {
    if sign == "==" { return .flag(left == right) }
    if sign == "!=" { return .flag(left != right) }
    guard case .number(let first) = left, case .number(let second) = right else { return .null }
    switch sign {
    case "<": return .flag(first < second)
    case "<=": return .flag(first <= second)
    case ">": return .flag(first > second)
    default: return .flag(first >= second)
    }
  }

  private static func slice(_ data: ChatValue, _ start: Int?, _ stop: Int?, _ step: Int) -> ChatValue {
    guard case .array(let items) = data else { return .null }
    let count = items.count
    func bound(_ value: Int?, _ usual: Int) -> Int {
      guard let value else { return usual }
      let moved = value < 0 ? value + count : value
      return step > 0 ? min(max(moved, 0), count) : min(max(moved, -1), count - 1)
    }
    let first = bound(start, step > 0 ? 0 : count - 1)
    let last = bound(stop, step > 0 ? count : -1)
    return .array(stride(from: first, to: last, by: step).map { items[$0] })
  }

  private static func each(_ base: ChatValue, _ spread: AutoJMESSpread, _ right: AutoJMESNode) throws -> ChatValue {
    let items: [ChatValue]
    switch (spread, base) {
    case (.values, .object(let fields)): items = fields.sorted { $0.key < $1.key }.map(\.value)
    case (.items, .array(let all)): items = all
    case (.slice(let start, let stop, let step), .array): items = slice(base, start, stop, step).items
    case (.filter(let condition), .array(let all)): items = try all.filter { truthy(try value(condition, $0)) }
    case (.flat, .array(let all)):
      items = all.flatMap { item -> [ChatValue] in
        if case .array(let inner) = item { return inner }
        return [item]
      }
    default: return .null
    }
    return .array(try items.map { try value(right, $0) }.filter { $0 != .null })
  }

  // MARK: Functions

  private static func call(_ name: String, _ nodes: [AutoJMESNode], _ data: ChatValue) throws -> ChatValue {
    func reference(_ index: Int) throws -> AutoJMESNode {
      guard nodes.indices.contains(index), case .reference(let inner) = nodes[index] else { throw AutoJMESRefusal() }
      return inner
    }
    func argument(_ index: Int) throws -> ChatValue {
      guard nodes.indices.contains(index) else { throw AutoJMESRefusal() }
      return try value(nodes[index], data)
    }
    func count(_ wanted: ClosedRange<Int>) throws {
      if !wanted.contains(nodes.count) { throw AutoJMESRefusal() }
    }
    switch name {
    case "map", "sort_by", "max_by", "min_by":
      try count(2...2)
      let mapped = name == "map"
      let list = try items(try argument(mapped ? 1 : 0))
      let inner = try reference(mapped ? 0 : 1)
      let keys = try list.map { try value(inner, $0) }
      if mapped { return .array(keys) }
      let order = try sorted(keys)
      if name == "sort_by" { return .array(order.map { list[$0] }) }
      // The first of equals, whichever end is asked for.
      guard let best = name == "max_by" ? order.last : order.first else { return .null }
      return list[keys.firstIndex(of: keys[best]) ?? best]
    case "merge":
      var fields: [String: ChatValue] = [:]
      for node in nodes { fields.merge(try object(try value(node, data))) { _, later in later } }
      return .object(fields)
    case "not_null":
      try count(1...Int.max)
      for node in nodes {
        let found = try value(node, data)
        if found != .null { return found }
      }
      return .null
    case "contains", "starts_with", "ends_with", "join":
      try count(2...2)
      return try pair(name, try argument(0), try argument(1))
    default:
      try count(1...1)
      return try single(name, try argument(0))
    }
  }

  private static func pair(_ name: String, _ first: ChatValue, _ second: ChatValue) throws -> ChatValue {
    switch name {
    case "contains":
      if case .array(let list) = first { return .flag(list.contains(second)) }
      let text = try string(first)
      guard case .string(let part) = second else { return .flag(false) }
      return .flag(part.isEmpty || text.contains(part))
    case "starts_with": return .flag(try string(first).hasPrefix(try string(second)))
    case "ends_with": return .flag(try string(first).hasSuffix(try string(second)))
    default: return .string(try items(second).map(string).joined(separator: try string(first)))
    }
  }

  private static func single(_ name: String, _ value: ChatValue) throws -> ChatValue {
    switch name {
    case "abs": return .number(abs(try number(value)))
    case "ceil": return .number(try number(value).rounded(.up))
    case "floor": return .number(try number(value).rounded(.down))
    case "sum": return .number(try items(value).map(number).reduce(0, +))
    case "avg":
      let list = try items(value).map(number)
      return list.isEmpty ? .null : .number(list.reduce(0, +) / Double(list.count))
    case "length":
      switch value {
      case .string(let text): return .number(Double(text.unicodeScalars.count))
      case .array(let list): return .number(Double(list.count))
      case .object(let fields): return .number(Double(fields.count))
      default: throw AutoJMESRefusal()
      }
    case "keys": return .array(try object(value).keys.sorted().map { .string($0) })
    case "values": return .array(try object(value).sorted { $0.key < $1.key }.map(\.value))
    case "max", "min", "sort":
      let list = try items(value)
      let order = try sorted(list).map { list[$0] }
      if name == "sort" { return .array(order) }
      return (name == "max" ? order.last : order.first) ?? .null
    case "reverse":
      if case .string(let text) = value { return .string(String(text.reversed())) }
      return .array(try items(value).reversed())
    case "to_array":
      if case .array = value { return value }
      return .array([value])
    case "to_string":
      if case .string = value { return value }
      return .string(compact(value))
    case "to_number":
      if case .number = value { return value }
      guard case .string(let text) = value, let number = Double(text) else { return .null }
      return .number(number)
    case "type": return .string(kind(value))
    default: throw AutoJMESRefusal()
    }
  }

  static func compact(_ value: ChatValue) -> String {
    let options: JSONSerialization.WritingOptions = [.fragmentsAllowed, .sortedKeys, .withoutEscapingSlashes]
    guard let data = try? JSONSerialization.data(withJSONObject: Auto.raw(value), options: options) else { return "" }
    return String(decoding: data, as: UTF8.self)
  }

  private static func kind(_ value: ChatValue) -> String {
    switch value {
    case .object: return "object"
    case .array: return "array"
    case .string: return "string"
    case .number: return "number"
    case .flag: return "boolean"
    case .null: return "null"
    }
  }

  private static func items(_ value: ChatValue) throws -> [ChatValue] {
    guard case .array(let items) = value else { throw AutoJMESRefusal() }
    return items
  }

  private static func object(_ value: ChatValue) throws -> [String: ChatValue] {
    guard case .object(let fields) = value else { throw AutoJMESRefusal() }
    return fields
  }

  private static func string(_ value: ChatValue) throws -> String {
    guard case .string(let text) = value else { throw AutoJMESRefusal() }
    return text
  }

  private static func number(_ value: ChatValue) throws -> Double {
    guard case .number(let number) = value else { throw AutoJMESRefusal() }
    return number
  }

  /// The places of the values in order: all numbers, or all texts. Equals keep the order they came in.
  private static func sorted(_ values: [ChatValue]) throws -> [Int] {
    let places = Array(values.indices)
    if case .number? = values.first {
      let numbers = try values.map(number)
      return places.sorted { (numbers[$0], $0) < (numbers[$1], $1) }
    }
    let texts = try values.map(string)
    return places.sorted { (texts[$0], $0) < (texts[$1], $1) }
  }
}
