import Foundation

/// A Mermaid flowchart (`flowchart` or `graph`) read into boxes, arrows and groups. Shapes, line kinds and
/// directions carry the names NessieUI draws them by. Colours, classes and clicks written in it are left out:
/// a picture in a message follows the app's theme and never opens an address of its own.
struct ChatFlowchart: Equatable {
  struct Node: Equatable {
    let id: String
    var label: String
    var shape: String
    var group: String?
  }

  struct Link: Equatable {
    let from: String
    let into: String
    var label = ""
    var line = "solid"
    var head = "arrow"
    var tail = "none"
  }

  struct Group: Equatable {
    let id: String
    let title: String
    let parent: String?
    var direction: String?
  }

  var direction = "downward"
  var nodes: [Node] = []
  var links: [Link] = []
  var groups: [Group] = []

  /// Nil when the source is another kind of diagram, too large, or not readable; the source is shown instead.
  static func parse(_ source: String) -> ChatFlowchart? {
    guard source.utf16.count <= 30_000 else { return nil }
    var statements = FlowchartText.statements(source)
    guard !statements.isEmpty, let header = FlowchartText.groups(statements.removeFirst(), FlowchartText.header)
    else { return nil }
    var reader = FlowchartReader(direction: FlowchartText.direction(header[1] ?? "") ?? "downward")
    for statement in statements {
      guard reader.read(statement), reader.chart.nodes.count <= 100, reader.chart.links.count <= 200
      else { return nil }
    }
    return reader.finished()
  }
}

/// Reads one statement after another, remembering which group is open.
private struct FlowchartReader {
  var chart = ChatFlowchart()
  private var open: [String] = []
  private var rest = ""

  init(direction: String) { chart.direction = direction }

  func finished() -> ChatFlowchart? {
    guard open.isEmpty else { return nil }
    var result = chart
    let groups = Set(chart.groups.map(\.id))
    // An arrow may end at a group; the group is then not a box as well.
    result.nodes.removeAll { groups.contains($0.id) }
    return result.nodes.isEmpty && result.groups.isEmpty ? nil : result
  }

  mutating func read(_ statement: String) -> Bool {
    let word = statement.prefix { !$0.isWhitespace && $0 != ":" }
    switch word {
    case "subgraph": return group(statement.dropFirst(word.count).trimmingCharacters(in: .whitespaces))
    case "end" where statement == "end": return open.popLast() != nil
    case "direction":
      let name = statement.dropFirst(word.count).trimmingCharacters(in: .whitespaces)
      guard let direction = FlowchartText.direction(name) else { return false }
      if let id = open.last, let index = chart.groups.lastIndex(where: { $0.id == id }) {
        chart.groups[index].direction = direction
      } else {
        chart.direction = direction
      }
      return true
    case "style", "classDef", "class", "linkStyle", "click", "accTitle", "accDescr": return true
    default:
      rest = statement
      return chain()
    }
  }

  private mutating func group(_ text: String) -> Bool {
    let named = FlowchartText.groups(text, #"^([^\s\["]+)\s*\[(.*)\]$"#)
    let title = FlowchartText.clean(named?[2] ?? text)
    let id = named?[1] ?? (title.isEmpty ? "group-\(chart.groups.count)" : title)
    guard !chart.groups.contains(where: { $0.id == id }) else { return false }
    chart.groups.append(ChatFlowchart.Group(id: id, title: title, parent: open.last))
    open.append(id)
    return true
  }

  private mutating func chain() -> Bool {
    guard var left = row() else { return false }
    while !rest.isEmpty {
      guard let link = arrow(), let right = row() else { return false }
      for from in left {
        for into in right {
          chart.links.append(ChatFlowchart.Link(
            from: from, into: into, label: link.label, line: link.line, head: link.head, tail: link.tail))
        }
      }
      left = right
    }
    return true
  }

  /// One node, or several joined with `&`.
  private mutating func row() -> [String]? {
    var ids: [String] = []
    repeat {
      if !ids.isEmpty { rest.removeFirst() }
      skipSpace()
      guard let id = node() else { return nil }
      ids.append(id)
      skipSpace()
    } while rest.hasPrefix("&")
    return ids
  }

  private mutating func skipSpace() { rest = String(rest.drop { $0.isWhitespace }) }

  private mutating func take(_ pattern: String) -> [String?]? {
    guard let found = FlowchartText.groups(rest, pattern) else { return nil }
    rest = String(rest.dropFirst((found[0] ?? "").count))
    return found
  }

  private mutating func node() -> String? {
    guard let id = take(#"^[\p{L}\p{N}_](?:[\p{L}\p{N}_]|[-./](?=[\p{L}\p{N}_]))*"#)?[0] else { return nil }
    var label: String?
    var shape: String?
    if let named = take(#"^@\{((?:"[^"]*"|[^"}])*)\}"#) {
      let found = FlowchartText.attributes(named[1] ?? "")
      (label, shape) = (found.label, found.shape)
    } else if let inside = body() {
      (label, shape) = (inside.label, inside.shape)
    } else if rest.first.map({ "([{>".contains($0) }) == true {
      return nil
    }
    _ = take(#"^:::[\w-]+"#)
    if let index = chart.nodes.firstIndex(where: { $0.id == id }) {
      if let label { chart.nodes[index].label = label }
      if let shape { chart.nodes[index].shape = shape }
      if chart.nodes[index].group == nil { chart.nodes[index].group = open.last }
    } else {
      chart.nodes.append(ChatFlowchart.Node(
        id: id, label: label ?? id, shape: shape ?? "rectangle", group: open.last))
    }
    return id
  }

  /// The words in a node's brackets, and the shape the brackets stand for.
  private mutating func body() -> (label: String, shape: String)? {
    for (opening, closings) in FlowchartText.brackets where rest.hasPrefix(opening) {
      let inside = rest.dropFirst(opening.count)
      let quoted = FlowchartText.groups(String(inside), #"^\s*("[^"]*")\s*"#)?[0] ?? ""
      let after = inside.dropFirst(quoted.count)
      let ends = closings.compactMap { closing, shape in
        (quoted.isEmpty ? after.range(of: closing) : after.hasPrefix(closing) ? after.range(of: closing) : nil)
          .map { (range: $0, shape: shape) }
      }
      guard let end = ends.min(by: { $0.range.lowerBound < $1.range.lowerBound }) else { continue }
      let label = quoted.isEmpty ? String(after[..<end.range.lowerBound]) : quoted
      rest = String(after[end.range.upperBound...])
      return (FlowchartText.clean(label), end.shape)
    }
    return nil
  }

  private mutating func arrow() -> ChatFlowchart.Link? {
    var words: String?
    let line: String, tail: String?, head: String?
    if let whole = take(FlowchartText.arrow) {
      (tail, line, head) = (whole[1], whole[2] ?? "", whole[3])
      words = take(#"^\s*\|("[^"]*"|[^|]*)\|"#)?[1]
    } else if let split = take(FlowchartText.openArrow) {
      (tail, line, words, head) = (split[1], split[2] ?? "", split[3], split[5])
    } else {
      return nil
    }
    let kind = line.hasPrefix("=") ? "thick" : line.hasPrefix("~") ? "hidden"
      : line.hasPrefix("-.") ? "dotted" : "solid"
    return ChatFlowchart.Link(
      from: "", into: "", label: FlowchartText.clean(words ?? ""), line: kind,
      head: FlowchartText.tips[head ?? ""] ?? "none", tail: FlowchartText.tips[tail ?? ""] ?? "none")
  }
}

/// The vocabulary of the language, and what its texts say once their markup is gone.
enum FlowchartText {
  static let header = #"^(?:graph|flowchart(?:-elk)?)(?:\s+(TB|TD|BT|RL|LR|>|<|\^|v))?$"#
  private static let ending = #"(-{2,}(?=[>xo])|-{3,}|={2,}(?=[>xo])|={3,}|-\.+-|~{3,})([>xo])?"#
  static let arrow = #"^(?:\w+@)?([<xo])?"# + ending
  static let openArrow =
    #"^(?:\w+@)?([<xo])?(--|==|-\.)\s*("[^"]*"|.+?)\s*(-{2,}(?=[>xo])|-{3,}|={2,}(?=[>xo])|={3,}|\.+-)([>xo])?"#
  static let tips = [">": "arrow", "<": "arrow", "x": "cross", "o": "circle"]
  /// Longer brackets first: `((` is not `(` followed by something.
  static let brackets: [(String, [(String, String)])] = [
    ("(((", [(")))", "doubleCircle")]), ("((", [("))", "circle")]), ("([", [("])", "stadium")]),
    ("(", [(")", "rounded")]), ("[[", [("]]", "subroutine")]), ("[(", [(")]", "cylinder")]),
    ("[/", [("/]", "leanRight"), ("\\]", "trapezoid")]), ("[\\", [("\\]", "leanLeft"), ("/]", "trapezoidFlipped")]),
    ("[", [("]", "rectangle")]), ("{{", [("}}", "hexagon")]), ("{", [("}", "diamond")]), (">", [("]", "flag")])
  ]
  private static let shapes = [
    "rounded": "rounded", "event": "rounded", "stadium": "stadium", "pill": "stadium", "terminal": "stadium",
    "fr-rect": "subroutine", "subproc": "subroutine", "subprocess": "subroutine", "subroutine": "subroutine",
    "cyl": "cylinder", "db": "cylinder", "database": "cylinder", "cylinder": "cylinder", "circle": "circle",
    "circ": "circle", "dbl-circ": "doubleCircle", "double-circle": "doubleCircle", "diam": "diamond",
    "decision": "diamond", "diamond": "diamond", "question": "diamond", "hex": "hexagon", "hexagon": "hexagon",
    "prepare": "hexagon", "lean-r": "leanRight", "lean-right": "leanRight", "in-out": "leanRight",
    "lean-l": "leanLeft", "lean-left": "leanLeft", "out-in": "leanLeft", "trap-b": "trapezoid",
    "trapezoid": "trapezoid", "priority": "trapezoid", "trap-t": "trapezoidFlipped", "manual": "trapezoidFlipped",
    "inv-trapezoid": "trapezoidFlipped", "odd": "flag"
  ]

  static func direction(_ name: String) -> String? {
    ["TB": "downward", "TD": "downward", "v": "downward", "BT": "upward", "^": "upward", "LR": "rightward",
     ">": "rightward", "RL": "leftward", "<": "leftward"][name]
  }

  /// `shape: diam, label: "Ready?"` of the long way to write a node.
  static func attributes(_ text: String) -> (label: String?, shape: String?) {
    let label = groups(text, #"(?:^|[\s,])label:\s*("[^"]*"|[^,]*)"#)?[1]
    let shape = groups(text, #"(?:^|[\s,])shape:\s*([\w-]+)"#)?[1]
    return (label.map(clean), shape.map { shapes[$0] ?? "rectangle" })
  }

  /// The source without comments, settings and front matter, one statement at a time. A quoted text may hold a
  /// line break or a semicolon.
  static func statements(_ source: String) -> [String] {
    var lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    lines = Array(lines.drop { $0.allSatisfy(\.isWhitespace) })
    if lines.first?.trimmingCharacters(in: .whitespaces) == "---" {
      let end = lines.dropFirst().firstIndex { $0.trimmingCharacters(in: .whitespaces) == "---" }
      lines = end.map { Array(lines[($0 + 1)...]) } ?? []
    }
    var found: [String] = []
    var current = ""
    var quoted = false
    var depth = 0
    func finish() {
      let statement = current.trimmingCharacters(in: .whitespaces)
      if !statement.isEmpty { found.append(statement) }
      current = ""
      depth = 0
    }
    for line in lines {
      if !quoted && line.trimmingCharacters(in: .whitespaces).hasPrefix("%%") { continue }
      for letter in line {
        if letter == "\"" { quoted.toggle() }
        if !quoted {
          if "([{".contains(letter) { depth += 1 }
          if ")]}".contains(letter) { depth = max(0, depth - 1) }
          if letter == ";" && depth == 0 {
            finish()
            continue
          }
        }
        current.append(letter)
      }
      if quoted { current.append("\n") } else { finish() }
    }
    finish()
    return found
  }

  static func clean(_ text: String) -> String {
    var words = text.trimmingCharacters(in: .whitespacesAndNewlines)
    for mark in ["\"", "`"] where words.count > 1 && words.hasPrefix(mark) && words.hasSuffix(mark) {
      words = String(words.dropFirst().dropLast())
      if mark == "`" { words = words.replacingOccurrences(of: "**", with: "") }
    }
    words = words.replacingOccurrences(of: "\\n", with: "\n")
    for (pattern, replacement) in [
      (#"<br\s*/?>"#, "\n"), (#"</?[a-zA-Z][^>]*>"#, ""), (#"\bfa[bsrl]?:fa-[\w-]+\s*"#, "")
    ] {
      words = words.replacingOccurrences(of: pattern, with: replacement, options: .regularExpression)
    }
    while let code = groups(words, #"[#&]#?(\d+);"#), let whole = code[0], let number = code[1] {
      let letter = UInt32(number).flatMap(Unicode.Scalar.init).map { String(Character($0)) } ?? ""
      words = words.replacingOccurrences(of: whole, with: letter == "#" || letter == "&" ? letter + "\u{2060}" : letter)
    }
    for (name, letter) in [("quot", "\""), ("lt", "<"), ("gt", ">"), ("nbsp", " "), ("amp", "&")] {
      words = words.replacingOccurrences(of: "[#&]\(name);", with: letter, options: .regularExpression)
    }
    return words.replacingOccurrences(of: "\u{2060}", with: "").trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// The match and its groups; a group that took no part is nil.
  static func groups(_ text: String, _ pattern: String) -> [String?]? {
    guard let expression = try? NSRegularExpression(pattern: pattern, options: .dotMatchesLineSeparators),
      let match = expression.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
    else { return nil }
    return (0..<match.numberOfRanges).map { index in
      Range(match.range(at: index), in: text).map { String(text[$0]) }
    }
  }
}
