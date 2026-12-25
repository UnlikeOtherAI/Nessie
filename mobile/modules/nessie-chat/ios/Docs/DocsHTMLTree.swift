import Foundation

/// An element of a stored document while it is read. Attribute names are lower case.
final class DocsElement {
  let name: String
  var attributes: [String: String]
  var children: [DocsHTMLNode] = []
  /// Set on the root when the reader left content out, as a browser does.
  var dropped = false

  init(_ name: String, attributes: [String: String] = [:]) {
    self.name = name
    self.attributes = attributes
  }

  func attribute(_ key: String) -> String? { attributes[key] }

  /// Everything written inside the element, as `textContent` reads it.
  var text: String { children.map(\.text).joined() }

  var elements: [DocsElement] {
    children.compactMap { node in
      guard case .element(let child) = node else { return nil }
      return child
    }
  }

  var classes: [String] {
    (attributes["class"] ?? "").split(separator: " ").map(String.init)
  }

  /// The `language-` class of the first element inside, which is where a code block keeps its language.
  var innerLanguage: String? {
    for child in elements {
      for name in child.classes where name.hasPrefix("language-") {
        return String(name.dropFirst("language-".count))
      }
    }
    return nil
  }
}

indirect enum DocsHTMLNode {
  case text(String)
  case element(DocsElement)

  var text: String {
    switch self {
    case .text(let value): return value
    case .element(let element): return element.text
    }
  }
}

/// Characters written as entities in a document. The table matches the one in the Kotlin reader;
/// a name it does not know stays as written.
enum DocsEntities {
  private static let table: [String: String] = [
    "nbsp": "\u{00A0}", "iexcl": "\u{00A1}", "cent": "\u{00A2}", "pound": "\u{00A3}", "curren": "\u{00A4}",
    "yen": "\u{00A5}", "brvbar": "\u{00A6}", "sect": "\u{00A7}", "uml": "\u{00A8}", "copy": "\u{00A9}",
    "ordf": "\u{00AA}", "laquo": "\u{00AB}", "not": "\u{00AC}", "shy": "\u{00AD}", "reg": "\u{00AE}",
    "macr": "\u{00AF}", "deg": "\u{00B0}", "plusmn": "\u{00B1}", "sup2": "\u{00B2}", "sup3": "\u{00B3}",
    "acute": "\u{00B4}", "micro": "\u{00B5}", "para": "\u{00B6}", "middot": "\u{00B7}", "cedil": "\u{00B8}",
    "sup1": "\u{00B9}", "ordm": "\u{00BA}", "raquo": "\u{00BB}", "frac14": "\u{00BC}", "frac12": "\u{00BD}",
    "frac34": "\u{00BE}", "iquest": "\u{00BF}", "times": "\u{00D7}", "divide": "\u{00F7}", "szlig": "\u{00DF}",
    "agrave": "\u{00E0}", "aacute": "\u{00E1}", "acirc": "\u{00E2}", "atilde": "\u{00E3}", "auml": "\u{00E4}",
    "aring": "\u{00E5}", "aelig": "\u{00E6}", "ccedil": "\u{00E7}", "egrave": "\u{00E8}", "eacute": "\u{00E9}",
    "ecirc": "\u{00EA}", "euml": "\u{00EB}", "igrave": "\u{00EC}", "iacute": "\u{00ED}", "icirc": "\u{00EE}",
    "iuml": "\u{00EF}", "eth": "\u{00F0}", "ntilde": "\u{00F1}", "ograve": "\u{00F2}", "oacute": "\u{00F3}",
    "ocirc": "\u{00F4}", "otilde": "\u{00F5}", "ouml": "\u{00F6}", "oslash": "\u{00F8}", "ugrave": "\u{00F9}",
    "uacute": "\u{00FA}", "ucirc": "\u{00FB}", "uuml": "\u{00FC}", "yacute": "\u{00FD}", "thorn": "\u{00FE}",
    "yuml": "\u{00FF}", "Agrave": "\u{00C0}", "Aacute": "\u{00C1}", "Acirc": "\u{00C2}", "Atilde": "\u{00C3}",
    "Auml": "\u{00C4}", "Aring": "\u{00C5}", "AElig": "\u{00C6}", "Ccedil": "\u{00C7}", "Egrave": "\u{00C8}",
    "Eacute": "\u{00C9}", "Ecirc": "\u{00CA}", "Euml": "\u{00CB}", "Igrave": "\u{00CC}", "Iacute": "\u{00CD}",
    "Icirc": "\u{00CE}", "Iuml": "\u{00CF}", "ETH": "\u{00D0}", "Ntilde": "\u{00D1}", "Ograve": "\u{00D2}",
    "Oacute": "\u{00D3}", "Ocirc": "\u{00D4}", "Otilde": "\u{00D5}", "Ouml": "\u{00D6}", "Oslash": "\u{00D8}",
    "Ugrave": "\u{00D9}", "Uacute": "\u{00DA}", "Ucirc": "\u{00DB}", "Uuml": "\u{00DC}", "Yacute": "\u{00DD}",
    "THORN": "\u{00DE}", "OElig": "\u{0152}", "oelig": "\u{0153}", "Scaron": "\u{0160}", "scaron": "\u{0161}",
    "Yuml": "\u{0178}", "fnof": "\u{0192}", "circ": "\u{02C6}", "tilde": "\u{02DC}", "ccaron": "\u{010D}",
    "Ccaron": "\u{010C}", "dcaron": "\u{010F}", "Dcaron": "\u{010E}", "ecaron": "\u{011B}", "Ecaron": "\u{011A}",
    "ncaron": "\u{0148}", "Ncaron": "\u{0147}", "rcaron": "\u{0159}", "Rcaron": "\u{0158}", "tcaron": "\u{0165}",
    "Tcaron": "\u{0164}", "uring": "\u{016F}", "Uring": "\u{016E}", "zcaron": "\u{017E}", "Zcaron": "\u{017D}",
    "lstrok": "\u{0142}", "Lstrok": "\u{0141}", "eogon": "\u{0119}", "Eogon": "\u{0118}", "aogon": "\u{0105}",
    "Aogon": "\u{0104}", "sacute": "\u{015B}", "Sacute": "\u{015A}", "nacute": "\u{0144}", "Nacute": "\u{0143}",
    "zdot": "\u{017C}", "Zdot": "\u{017B}", "quot": "\u{0022}", "apos": "'", "amp": "&", "lt": "<", "gt": ">",
    "ensp": "\u{2002}", "emsp": "\u{2003}", "thinsp": "\u{2009}", "zwnj": "\u{200C}", "zwj": "\u{200D}",
    "ndash": "\u{2013}", "mdash": "\u{2014}", "lsquo": "\u{2018}", "rsquo": "\u{2019}", "sbquo": "\u{201A}",
    "ldquo": "\u{201C}", "rdquo": "\u{201D}", "bdquo": "\u{201E}", "dagger": "\u{2020}", "Dagger": "\u{2021}",
    "bull": "\u{2022}", "hellip": "\u{2026}", "permil": "\u{2030}", "prime": "\u{2032}", "Prime": "\u{2033}",
    "lsaquo": "\u{2039}", "rsaquo": "\u{203A}", "oline": "\u{203E}", "frasl": "\u{2044}", "euro": "\u{20AC}",
    "trade": "\u{2122}", "check": "\u{2713}", "star": "\u{2605}", "spades": "\u{2660}", "clubs": "\u{2663}",
    "hearts": "\u{2665}", "diams": "\u{2666}", "alpha": "\u{03B1}", "beta": "\u{03B2}", "gamma": "\u{03B3}",
    "delta": "\u{03B4}", "pi": "\u{03C0}", "sigma": "\u{03C3}", "omega": "\u{03C9}", "Delta": "\u{0394}",
    "Sigma": "\u{03A3}", "Omega": "\u{03A9}", "larr": "\u{2190}", "uarr": "\u{2191}", "rarr": "\u{2192}",
    "darr": "\u{2193}", "harr": "\u{2194}", "infin": "\u{221E}", "ne": "\u{2260}", "le": "\u{2264}",
    "ge": "\u{2265}", "minus": "\u{2212}", "radic": "\u{221A}", "sum": "\u{2211}", "prod": "\u{220F}",
    "int": "\u{222B}", "asymp": "\u{2248}", "equiv": "\u{2261}", "perp": "\u{22A5}", "sdot": "\u{22C5}",
  ]

  /// Replaces the entities a document may hold. Anything that is not one stays as written.
  static func decode(_ text: String) -> String {
    guard text.contains("&"), text.contains(";") else { return text }
    var result = ""
    var rest = text[...]
    while let open = rest.firstIndex(of: "&"), let close = rest[open...].firstIndex(of: ";") {
      let name = String(rest[rest.index(after: open)..<close])
      guard name.count <= 32, let value = named(name) else {
        result += rest[rest.startIndex...open]
        rest = rest[rest.index(after: open)...]
        continue
      }
      result += rest[rest.startIndex..<open]
      result += value
      rest = rest[close...].dropFirst()
    }
    return result + rest
  }

  private static func named(_ name: String) -> String? {
    if name.hasPrefix("#x") || name.hasPrefix("#X") {
      return number(name.dropFirst(2), radix: 16)
    }
    if name.hasPrefix("#") { return number(name.dropFirst(), radix: 10) }
    return table[name]
  }

  private static func number(_ digits: Substring, radix: Int) -> String? {
    guard !digits.isEmpty, digits.count <= 8, let value = UInt32(digits, radix: radix),
          let scalar = Unicode.Scalar(value) else { return nil }
    return String(Character(scalar))
  }
}

private enum DocsToken {
  case text(String)
  case start(DocsElement, empty: Bool)
  case end(String)
}

/// Reads the source one token at a time: text, a start tag with its attributes, or an end tag.
private struct DocsCursor {
  private let bytes: [UInt8]
  private var position = 0
  // Static, as the character tests below are: `take` holds the scanner while it asks them.
  private static let tagOpen: UInt8 = 60
  private static let tagClose: UInt8 = 62

  init(_ text: String) { bytes = Array(text.utf8) }

  private func peek(_ offset: Int = 0) -> UInt8? {
    let index = position + offset
    return index < bytes.count ? bytes[index] : nil
  }

  private static func lower(_ byte: UInt8) -> UInt8 { (65...90).contains(byte) ? byte + 32 : byte }

  private static func isSpace(_ byte: UInt8) -> Bool {
    byte == 32 || (9...13).contains(byte)
  }

  private static func isName(_ byte: UInt8, start: Bool) -> Bool {
    if (65...90).contains(byte) || (97...122).contains(byte) { return true }
    if start { return false }
    return (48...57).contains(byte) || [45, 58, 46, 95].contains(byte)
  }

  /// Whether the lower-case ASCII `text` starts at the cursor.
  private func matches(_ text: String) -> Bool {
    let needle = Array(text.utf8)
    guard position + needle.count <= bytes.count else { return false }
    return needle.indices.allSatisfy { Self.lower(bytes[position + $0]) == needle[$0] }
  }

  private mutating func take(_ body: (UInt8) -> Bool) -> [UInt8] {
    let start = position
    while position < bytes.count, let byte = peek(), body(byte) { position += 1 }
    return Array(bytes[start..<position])
  }

  private func words(_ raw: [UInt8]) -> String {
    let decoded = String(decoding: raw, as: UTF8.self)
    return DocsEntities.decode(
      decoded.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n"))
  }

  /// The untouched source up to the end tag of a `script` or `style` element.
  mutating func rawText(closing name: String) -> String {
    let start = position
    while position < bytes.count {
      if peek() == Self.tagOpen, matches("</" + name) { break }
      position += 1
    }
    let raw = String(decoding: bytes[start..<position], as: UTF8.self)
    return raw.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
  }

  private mutating func skipDeclaration() {
    let comment = matches("<!--")
    position += comment ? 4 : 2
    while position < bytes.count {
      if comment, matches("-->") {
        position += 3
        return
      }
      if !comment, peek() == Self.tagClose {
        position += 1
        return
      }
      position += 1
    }
  }

  private mutating func skipSpace() {
    _ = take { Self.isSpace($0) }
  }

  private mutating func readName() -> String {
    var name = take { Self.isName($0, start: false) }
    for index in name.indices { name[index] = Self.lower(name[index]) }
    return String(decoding: name, as: UTF8.self)
  }

  private mutating func readValue() -> String {
    guard let quote = peek() else { return "" }
    if quote == 34 || quote == 39 {
      position += 1
      let raw = take { $0 != quote }
      if peek() == quote { position += 1 }
      return words(raw)
    }
    return words(take { !Self.isSpace($0) && $0 != Self.tagClose })
  }

  private mutating func readEnd() -> String? {
    position += 2
    skipSpace()
    let name = readName()
    while let byte = peek(), byte != Self.tagClose { position += 1 }
    if peek() == Self.tagClose { position += 1 }
    return name.isEmpty ? nil : name
  }

  private mutating func readStart() -> (DocsElement, Bool) {
    position += 1
    let name = readName()
    var attributes: [String: String] = [:]
    while let byte = peek() {
      if byte == Self.tagClose {
        position += 1
        return (DocsElement(name, attributes: attributes), false)
      }
      if byte == 47 {
        position += 1
        if peek() == Self.tagClose {
          position += 1
          return (DocsElement(name, attributes: attributes), true)
        }
        continue
      }
      let key = readName()
      if key.isEmpty, peek() != 61 {
        // A character no attribute starts with: step over it.
        position += 1
        continue
      }
      skipSpace()
      var value = ""
      if peek() == 61 {
        position += 1
        skipSpace()
        value = readValue()
      }
      if !key.isEmpty, attributes[key] == nil { attributes[key] = value }
      skipSpace()
    }
    return (DocsElement(name, attributes: attributes), true)
  }

  mutating func token() -> DocsToken? {
    while position < bytes.count {
      if peek() != Self.tagOpen { return .text(words(take { $0 != Self.tagOpen })) }
      let next = peek(1)
      if next == UInt8(ascii: "!") {
        skipDeclaration()
      } else if next == UInt8(ascii: "/") {
        if let name = readEnd() { return .end(name) }
      } else if let next, Self.isName(next, start: true) {
        let (element, empty) = readStart()
        return .start(element, empty: empty)
      } else {
        position += 1
        return .text("<")
      }
    }
    return nil
  }
}

/// Reads a stored document into elements the way a browser would, closing what a writer left open.
enum DocsHTMLTree {
  private static let voidElements: Set<String> = [
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
  ]
  private static let rawText: Set<String> = ["script", "style"]
  /// Parts of a table that a browser drops when they stand outside one.
  private static let tableParts: Set<String> = [
    "caption", "col", "colgroup", "frame", "head", "tbody", "td", "tfoot", "th", "thead", "tr",
  ]
  private static let buttonScope: Set<String> = [
    "applet", "body", "button", "caption", "html", "marquee", "object", "table", "td", "template", "th",
  ]
  private static let closesParagraph: Set<String> = [
    "address", "article", "aside", "blockquote", "center", "dd", "details", "dialog", "dir", "div", "dl", "dt",
    "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr",
    "hgroup", "li", "main", "menu", "nav", "ol", "p", "pre", "section", "summary", "table", "ul", "xmp",
  ]

  static func parse(_ html: String) -> DocsElement {
    var cursor = DocsCursor(html)
    let root = DocsElement("#root")
    var stack = [root]
    while let token = cursor.token() {
      switch token {
      case .text(let value):
        stack[stack.count - 1].children.append(.text(value))
      case .end(let name):
        close(name, stack: &stack)
      case .start(let element, let empty):
        admit(element, empty: empty, cursor: &cursor, stack: &stack)
      }
    }
    return root
  }

  /// Closes the element the end tag names, and everything opened inside it. A stray end tag closes nothing.
  private static func close(_ name: String, stack: inout [DocsElement]) {
    guard name != "body", name != "html" else { return }
    for index in stride(from: stack.count - 1, through: 1, by: -1) where stack[index].name == name {
      stack.removeSubrange(index...)
      return
    }
  }

  /// Ends an element a browser ends by itself: a new list item ends the open one, a block ends an open paragraph.
  private static func implyEnd(_ targets: Set<String>, until boundaries: Set<String>, stack: inout [DocsElement]) {
    for index in stride(from: stack.count - 1, through: 1, by: -1) {
      let name = stack[index].name
      if boundaries.contains(name) { return }
      if targets.contains(name) {
        stack.removeSubrange(index...)
        return
      }
    }
  }

  private static func endsBefore(_ name: String, stack: inout [DocsElement]) {
    switch name {
    case "li": implyEnd(["li"], until: ["ul", "ol"], stack: &stack)
    case "td", "th": implyEnd(["td", "th"], until: ["tr", "table"], stack: &stack)
    case "tr": implyEnd(["tr"], until: ["table"], stack: &stack)
    case "tbody", "thead", "tfoot", "caption", "colgroup": implyEnd(["tr"], until: ["table"], stack: &stack)
    case "dt", "dd": implyEnd(["dt", "dd"], until: ["dl"], stack: &stack)
    default: break
    }
    if closesParagraph.contains(name) { implyEnd(["p"], until: buttonScope, stack: &stack) }
  }

  private static func admit(
    _ element: DocsElement, empty: Bool, cursor: inout DocsCursor, stack: inout [DocsElement]
  ) {
    endsBefore(element.name, stack: &stack)
    // A table part outside a table is never shown; its content is read and dropped with it.
    let insideTable = stack.contains { $0.name == "table" }
    let stray = tableParts.contains(element.name) && !insideTable
    if stray {
      stack[0].dropped = true
    } else {
      stack[stack.count - 1].children.append(.element(element))
    }
    if rawText.contains(element.name) {
      element.children.append(.text(cursor.rawText(closing: element.name)))
      return
    }
    if empty || voidElements.contains(element.name) { return }
    stack.append(element)
  }
}
