import Foundation

/// The rules of a drawing's own `<style>`: by element, class or id, alone or together. A rule for anything more
/// particular (a child, a state, a media query) is left out.
struct VectorSheet {
  struct Rule {
    var element = ""
    var identifier = ""
    var classes: [String] = []
    let declarations: [String: String]
    var weight: Int { (identifier.isEmpty ? 0 : 100) + classes.count * 10 + (element.isEmpty ? 0 : 1) }

    func matches(_ target: VectorElement, classes named: Set<String>) -> Bool {
      (element.isEmpty || element == target.name) && (identifier.isEmpty || identifier == target.attributes["id"])
        && classes.allSatisfy(named.contains)
    }
  }

  private(set) var rules: [Rule] = []
  /// False when a rule was left out.
  private(set) var isComplete = true

  init(_ sheets: [String]) {
    for sheet in sheets { read(sheet) }
    // Later and more particular rules win. The sort keeps the order of equals.
    rules = rules.enumerated().sorted { ($0.element.weight, $0.offset) < ($1.element.weight, $1.offset) }
      .map(\.element)
  }

  private mutating func read(_ sheet: String) {
    var text = sheet[...]
    var plain = ""
    while let open = text.range(of: "/*") {
      plain += text[..<open.lowerBound]
      text = text.range(of: "*/", range: open.upperBound..<text.endIndex).map { text[$0.upperBound...] } ?? ""
    }
    plain += text
    var rest = plain[...]
    while let open = rest.firstIndex(of: "{") {
      let selectors = rest[..<open]
      guard let end = Self.end(of: rest, from: open) else { return }
      if selectors.contains("@") {
        if !selectors.contains("@font-face") { isComplete = false }
      } else {
        let declarations = Self.declarations(String(rest[rest.index(after: open)..<end]))
        for selector in selectors.split(separator: ",") { add(String(selector), declarations) }
      }
      rest = rest[rest.index(after: end)...]
    }
  }

  private static func end(of text: Substring, from open: Substring.Index) -> Substring.Index? {
    var depth = 0
    for index in text[open...].indices {
      if text[index] == "{" { depth += 1 }
      if text[index] == "}" { depth -= 1 }
      if depth == 0 { return index }
    }
    return nil
  }

  private mutating func add(_ words: String, _ declarations: [String: String]) {
    let selector = words.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !selector.isEmpty, !selector.contains(where: { $0.isWhitespace || ">+~:[".contains($0) }) else {
      isComplete = false
      return
    }
    var rule = Rule(declarations: declarations)
    var kind: Character = " "
    var part = ""
    func close(_ rule: inout Rule) {
      switch kind {
      case ".": rule.classes.append(part)
      case "#": rule.identifier = part
      default: rule.element = part == "*" ? "" : part
      }
      part = ""
    }
    for letter in selector {
      if letter == "." || letter == "#" {
        close(&rule)
        kind = letter
      } else {
        part.append(letter)
      }
    }
    close(&rule)
    rules.append(rule)
  }

  static func declarations(_ text: String) -> [String: String] {
    var found: [String: String] = [:]
    for line in text.split(separator: ";") {
      guard let colon = line.firstIndex(of: ":") else { continue }
      let value = line[line.index(after: colon)...].replacingOccurrences(of: "!important", with: "")
      found[line[..<colon].trimmingCharacters(in: .whitespacesAndNewlines).lowercased()] =
        value.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    return found
  }
}

/// What an element says about how it looks, with what it takes from the elements around it.
struct VectorStyle {
  private static let handedDown: Set<String> = [
    "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap",
    "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray", "stroke-dashoffset", "color", "font-size",
    "font-family", "font-weight", "font-style", "text-anchor", "visibility", "clip-rule", "marker-start",
    "marker-end", "marker-mid", "letter-spacing"
  ]
  private static let own: Set<String> = [
    "opacity", "display", "clip-path", "mask", "filter", "stop-color", "stop-opacity", "dominant-baseline",
    "alignment-baseline", "transform"
  ]

  private var values: [String: String] = [:]
  var fontSize: CGFloat = 16

  init() {}

  init(_ element: VectorElement, in sheet: VectorSheet, under parent: VectorStyle) {
    values = parent.values.filter { Self.handedDown.contains($0.key) }
    fontSize = parent.fontSize
    var said = element.attributes.filter { Self.handedDown.contains($0.key) || Self.own.contains($0.key) }
    let classes = Set((element.attributes["class"] ?? "").split(whereSeparator: \.isWhitespace).map(String.init))
    for rule in sheet.rules where rule.matches(element, classes: classes) {
      said.merge(rule.declarations) { _, new in new }
    }
    if let inline = element.attributes["style"] {
      said.merge(VectorSheet.declarations(inline)) { _, new in new }
    }
    for (key, value) in said where value != "inherit" { values[key] = value }
    if let size = said["font-size"] {
      fontSize = VectorLength.read(size, of: parent.fontSize, font: parent.fontSize) ?? parent.fontSize
    }
  }

  subscript(_ key: String) -> String? { values[key] }

  func number(_ key: String, _ fallback: CGFloat, of whole: CGFloat = 1) -> CGFloat {
    values[key].flatMap { VectorLength.read($0, of: whole, font: fontSize) } ?? fallback
  }

  /// The id inside `url(#id)`.
  func reference(_ key: String) -> String? { values[key].flatMap(Self.reference) }

  static func reference(_ words: String) -> String? {
    guard words.hasPrefix("url("), let end = words.firstIndex(of: ")") else { return nil }
    let inside = words[words.index(words.startIndex, offsetBy: 4)..<end]
      .trimmingCharacters(in: CharacterSet(charactersIn: "\"' "))
    return inside.hasPrefix("#") ? String(inside.dropFirst()) : nil
  }

  func color(_ words: String) -> VectorColor? {
    guard words.lowercased() == "currentcolor" else { return VectorColor.read(words) }
    return values["color"].flatMap { $0.lowercased() == "currentcolor" ? nil : VectorColor.read($0) } ?? .black
  }
}
