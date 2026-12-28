import Foundation

/// The part of JMESPath a Transform step is written in, so the designer can show what an expression gives
/// before it runs (`jmespath-preview.ts`). The server compiles the same expression again when it is saved.
enum AutoJMESPath {
  private static let longest = 4 * 1024

  enum Answer {
    case empty
    case value(ChatValue)
    case refused(String)
  }

  /// Why an expression cannot be read, or nil.
  static func problem(_ expression: String) -> String? {
    if expression.utf8.count > longest {
      return adminText("workflows.expressionTooLong", ["limit": String(longest)])
    }
    do {
      var parser = try AutoJMESParser(expression)
      _ = try parser.whole()
      return nil
    } catch {
      return adminText("workflows.invalidExpression")
    }
  }

  static func preview(_ expression: String, _ sample: ChatValue) -> Answer {
    let trimmed = expression.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return .empty }
    if let problem = Self.problem(trimmed) { return .refused(problem) }
    do {
      var parser = try AutoJMESParser(trimmed)
      return .value(try AutoJMESRun.value(try parser.whole(), sample))
    } catch {
      return .refused(adminText("workflows.invalidExpression"))
    }
  }

  // MARK: The sample a person picks from

  struct Branch {
    let expression: String
    let preview: String
    let children: [Branch]
  }

  struct SampleContext {
    let document: ChatValue
    let outputs: [String: ChatValue]
    let relative: Bool
  }

  /// Only step outputs are recorded. Never substitute one for a different input or a computed source.
  static func samples(_ outputs: [String: ChatValue], source: ChatValue?) -> SampleContext? {
    guard let source, source != .string("") else {
      let steps = outputs.mapValues { ChatValue.object(["output": $0]) }
      return SampleContext(document: .object(["steps": .object(steps)]), outputs: outputs, relative: false)
    }
    guard case .string(let raw) = source else { return nil }
    let token = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard token.hasPrefix("{{"), token.hasSuffix("}}") else { return nil }
    let parts = String(token.dropFirst(2).dropLast(2)).trimmingCharacters(in: .whitespacesAndNewlines)
      .components(separatedBy: ".")
    guard parts.count >= 3, parts[0] == "steps", parts[2] == "output",
          var value = outputs[parts[1]] else { return nil }
    for key in parts.dropFirst(3) {
      if case .array(let values) = value {
        guard let index = Int(key), values.indices.contains(index) else { return nil }
        value = values[index]
      } else {
        guard let child = Auto.fields(value)[key] else { return nil }
        value = child
      }
    }
    return SampleContext(document: value, outputs: [parts[1]: value], relative: true)
  }

  /// What one earlier step gave, as a tree whose every line is the expression for it.
  static func tree(_ root: String, _ sample: ChatValue, relative: Bool) -> Branch {
    branch(sample, relative ? "" : "steps" + segment(root, first: false) + ".output", 0)
  }

  private static func segment(_ key: String, first: Bool) -> String {
    let plain = key.range(of: "^[A-Za-z_][A-Za-z0-9_]*$", options: .regularExpression) != nil
    let name = plain ? key
      : "\"" + key.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"") + "\""
    return first ? name : "." + name
  }

  private static func branch(_ value: ChatValue, _ path: String, _ depth: Int) -> Branch {
    var children: [Branch] = []
    if depth < 6 {
      switch value {
      case .array(let items):
        children = items.prefix(40).enumerated().map {
          branch($0.element, path + "[" + String($0.offset) + "]", depth + 1)
        }
      case .object(let fields):
        children = fields.sorted { $0.key < $1.key }.prefix(40).map {
          branch($0.value, path + segment($0.key, first: path.isEmpty), depth + 1)
        }
      default: break
      }
    }
    return Branch(expression: path.isEmpty ? "@" : path, preview: preview(value), children: children)
  }

  private static func preview(_ value: ChatValue) -> String {
    switch value {
    case .null: return "null"
    case .string(let text): return "\"" + (text.count > 48 ? String(text.prefix(48)) + "…" : text) + "\""
    case .array(let items): return "[" + String(items.count) + "]"
    case .object: return "{…}"
    default: return Auto.pretty(value)
    }
  }
}

/// An expression as it was read.
indirect enum AutoJMESNode {
  case current
  case literal(ChatValue)
  case field(String)
  case index(Int)
  case slice(Int?, Int?, Int)
  case then(AutoJMESNode, AutoJMESNode)
  /// `*`, `[*]`, `[]` and `[?…]`: the right side is asked of each value the left side gives.
  case each(AutoJMESNode, AutoJMESSpread, AutoJMESNode)
  case list([AutoJMESNode])
  case hash([(String, AutoJMESNode)])
  case compare(String, AutoJMESNode, AutoJMESNode)
  case and(AutoJMESNode, AutoJMESNode)
  case or(AutoJMESNode, AutoJMESNode)
  case not(AutoJMESNode)
  case call(String, [AutoJMESNode])
  case reference(AutoJMESNode)
}

indirect enum AutoJMESSpread {
  case values, items, flat, slice(Int?, Int?, Int), filter(AutoJMESNode)
}

struct AutoJMESRefusal: Error {}

/// Reads an expression, strongest binding first.
struct AutoJMESParser {
  private enum Token: Equatable {
    case name(String), quoted(String), literal(ChatValue), number(Int), sign(String), end
  }

  private var tokens: [Token] = []
  private var at = 0

  init(_ text: String) throws {
    let all = Array(text)
    var index = 0
    func take(until quote: Character) throws -> String {
      var out = ""
      index += 1
      while index < all.count, all[index] != quote {
        if all[index] == "\\", index + 1 < all.count {
          if all[index + 1] == quote { out.append(quote) } else { out += [all[index], all[index + 1]] }
          index += 2
        } else {
          out.append(all[index])
          index += 1
        }
      }
      guard index < all.count else { throw AutoJMESRefusal() }
      index += 1
      return out
    }
    while index < all.count {
      let mark = all[index]
      if mark.isWhitespace {
        index += 1
      } else if mark.isASCII, mark.isLetter || mark == "_" {
        let start = index
        while index < all.count, all[index].isASCII, all[index].isLetter || all[index].isNumber || all[index] == "_" {
          index += 1
        }
        tokens.append(.name(String(all[start..<index])))
      } else if mark.isASCII, mark.isNumber || mark == "-" {
        let start = index
        index += 1
        while index < all.count, all[index].isASCII, all[index].isNumber { index += 1 }
        guard let number = Int(String(all[start..<index])) else { throw AutoJMESRefusal() }
        tokens.append(.number(number))
      } else if mark == "\"" {
        let raw = try take(until: "\"").replacingOccurrences(of: "\"", with: "\\\"")
        guard let text = Auto.parse("\"" + raw + "\""), case .string(let name) = text else { throw AutoJMESRefusal() }
        tokens.append(.quoted(name))
      } else if mark == "'" {
        tokens.append(.literal(.string(try take(until: "'"))))
      } else if mark == "`" {
        let raw = try take(until: "`").trimmingCharacters(in: .whitespacesAndNewlines)
        tokens.append(.literal(Auto.parse(raw) ?? .string(raw)))
      } else {
        let two = index + 1 < all.count ? String(all[index...(index + 1)]) : ""
        if ["||", "&&", "==", "!=", "<=", ">=", "[?", "[]"].contains(two) {
          tokens.append(.sign(two))
          index += 2
        } else if ".*[]{}(),:|<>!@&".contains(mark) {
          tokens.append(.sign(String(mark)))
          index += 1
        } else {
          throw AutoJMESRefusal()
        }
      }
    }
  }

  private var next: Token { at < tokens.count ? tokens[at] : .end }

  private mutating func take(_ sign: String) -> Bool {
    guard next == .sign(sign) else { return false }
    at += 1
    return true
  }

  private mutating func need(_ sign: String) throws {
    if !take(sign) { throw AutoJMESRefusal() }
  }

  mutating func whole() throws -> AutoJMESNode {
    let node = try expression(0)
    guard next == .end else { throw AutoJMESRefusal() }
    return node
  }

  private static func power(_ token: Token) -> Int {
    guard case .sign(let sign) = token else { return 0 }
    switch sign {
    case "|": return 1
    case "||": return 2
    case "&&": return 3
    case "==", "!=", "<", "<=", ">", ">=": return 5
    case "[]": return 9
    case "*": return 20
    case "[?": return 21
    case ".": return 40
    case "{": return 50
    case "[": return 55
    default: return 0
    }
  }

  private mutating func expression(_ strength: Int) throws -> AutoJMESNode {
    var left = try head()
    while Self.power(next) > strength { left = try tail(left) }
    return left
  }

  private mutating func head() throws -> AutoJMESNode {
    let token = next
    at += 1
    switch token {
    case .literal(let value): return .literal(value)
    case .quoted(let name): return .field(name)
    case .name(let name): return try take("(") ? call(name) : .field(name)
    case .sign("@"): return .current
    case .sign("!"): return .not(try expression(45))
    case .sign("&"): return .reference(try expression(0))
    case .sign("*"): return .each(.current, .values, try projected(20))
    case .sign("[]"): return .each(.current, .flat, try projected(9))
    case .sign("[?"): return try filter(.current)
    case .sign("{"): return try hash()
    case .sign("["): return try bracket(.current, first: true)
    case .sign("("):
      let node = try expression(0)
      try need(")")
      return node
    default: throw AutoJMESRefusal()
    }
  }

  private mutating func tail(_ left: AutoJMESNode) throws -> AutoJMESNode {
    guard case .sign(let sign) = next else { throw AutoJMESRefusal() }
    at += 1
    switch sign {
    case "|": return .then(left, try expression(1))
    case "||": return .or(left, try expression(2))
    case "&&": return .and(left, try expression(3))
    case "==", "!=", "<", "<=", ">", ">=": return .compare(sign, left, try expression(5))
    case "[]": return .each(left, .flat, try projected(9))
    case "[?": return try filter(left)
    case "[": return try bracket(left, first: false)
    case ".":
      if take("*") { return .each(left, .values, try projected(20)) }
      return .then(left, try after(40))
    default: throw AutoJMESRefusal()
    }
  }

  /// What may follow a dot: a name, a function, `[a, b]` or `{a: b}`.
  private mutating func after(_ strength: Int) throws -> AutoJMESNode {
    switch next {
    case .name, .quoted, .sign("*"): return try expression(strength)
    case .sign("["):
      at += 1
      return try list()
    case .sign("{"):
      at += 1
      return try hash()
    default: throw AutoJMESRefusal()
    }
  }

  private mutating func projected(_ strength: Int) throws -> AutoJMESNode {
    if Self.power(next) < 10 { return .current }
    if next == .sign("[") || next == .sign("[?") { return try expressionAfterCurrent(strength) }
    guard take(".") else { throw AutoJMESRefusal() }
    return try after(strength)
  }

  private mutating func expressionAfterCurrent(_ strength: Int) throws -> AutoJMESNode {
    let filtered = next == .sign("[?")
    at += 1
    var left = try filtered ? filter(.current) : bracket(.current, first: true)
    while Self.power(next) > strength { left = try tail(left) }
    return left
  }

  private mutating func filter(_ left: AutoJMESNode) throws -> AutoJMESNode {
    let condition = try expression(0)
    try need("]")
    let right: AutoJMESNode = try next == .sign("[]") ? .current : projected(21)
    return .each(left, .filter(condition), right)
  }

  private mutating func bracket(_ left: AutoJMESNode, first: Bool) throws -> AutoJMESNode {
    if take("*") {
      if take("]") { return .each(left, .items, try projected(20)) }
      guard first else { throw AutoJMESRefusal() }
      at -= 1
      return try list()
    }
    let numbered: Bool
    if case .number = next { numbered = true } else { numbered = next == .sign(":") }
    guard numbered else {
      guard first else { throw AutoJMESRefusal() }
      return try list()
    }
    var parts: [Int?] = [nil]
    while next != .sign("]") {
      if take(":") {
        parts.append(nil)
      } else if case .number(let number) = next, parts[parts.count - 1] == nil {
        at += 1
        parts[parts.count - 1] = number
      } else {
        throw AutoJMESRefusal()
      }
    }
    at += 1
    if parts.count == 1, let index = parts[0] { return .then(left, .index(index)) }
    let step = parts.count > 2 ? parts[2] ?? 1 : 1
    guard (2...3).contains(parts.count), step != 0 else { throw AutoJMESRefusal() }
    return .each(left, .slice(parts[0], parts[1], step), try projected(20))
  }

  private mutating func list() throws -> AutoJMESNode {
    var nodes = [try expression(0)]
    while take(",") { nodes.append(try expression(0)) }
    try need("]")
    return .list(nodes)
  }

  private mutating func hash() throws -> AutoJMESNode {
    var pairs: [(String, AutoJMESNode)] = []
    repeat {
      let name: String
      switch next {
      case .name(let text), .quoted(let text): name = text
      default: throw AutoJMESRefusal()
      }
      at += 1
      try need(":")
      pairs.append((name, try expression(0)))
    } while take(",")
    try need("}")
    return .hash(pairs)
  }

  private mutating func call(_ name: String) throws -> AutoJMESNode {
    var arguments: [AutoJMESNode] = []
    if take(")") { return .call(name, arguments) }
    repeat { arguments.append(try expression(0)) } while take(",")
    try need(")")
    return .call(name, arguments)
  }
}
