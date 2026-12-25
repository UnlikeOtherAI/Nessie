import Foundation

/// One element of the file, with its words where they stand.
final class VectorElement {
  enum Child {
    case element(VectorElement)
    case words(String)
  }

  let name: String
  let attributes: [String: String]
  fileprivate(set) var children: [Child] = []

  init(name: String, attributes: [String: String]) {
    self.name = name
    self.attributes = attributes
  }

  var elements: [VectorElement] {
    children.compactMap { child in
      if case .element(let element) = child { return element }
      return nil
    }
  }

  var words: String {
    children.map { child in
      switch child {
      case .element(let element): return element.words
      case .words(let words): return words
      }
    }.joined()
  }

  var link: String? { attributes["href"] ?? attributes["xlink:href"] }

  func number(_ key: String, _ fallback: CGFloat = 0) -> CGFloat {
    attributes[key].flatMap { VectorLength.read($0) } ?? fallback
  }
}

/// Reads the file into elements. Nothing it names is opened: no entity, no style sheet, no other file.
final class VectorTree: NSObject, XMLParserDelegate {
  static let elementLimit = 20_000
  static let depthLimit = 64

  private(set) var root: VectorElement?
  private(set) var named: [String: VectorElement] = [:]
  private(set) var sheets: [String] = []
  private var open: [VectorElement] = []
  private var count = 0
  private var failed = false

  static func read(_ data: Data) -> VectorTree? {
    // Two bytes to a letter would hide an entity from this look.
    guard !data.contains(0),
      let source = String(data: data, encoding: .utf8) ?? String(data: data, encoding: .isoLatin1),
      source.range(of: "<!ENTITY", options: .caseInsensitive) == nil else { return nil }
    let tree = VectorTree()
    let parser = XMLParser(data: data)
    parser.shouldResolveExternalEntities = false
    parser.delegate = tree
    // A file cut short still shows what it has, as a browser does, once its page is known.
    _ = parser.parse()
    guard !tree.failed, tree.root?.name == "svg" else { return nil }
    return tree
  }

  func parser(
    _ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?,
    attributes: [String: String] = [:]
  ) {
    count += 1
    guard count <= Self.elementLimit, open.count < Self.depthLimit else {
      failed = true
      return parser.abortParsing()
    }
    let plain = name.hasPrefix("svg:") ? String(name.dropFirst(4)) : name
    let element = VectorElement(name: plain, attributes: attributes)
    if let above = open.last { above.children.append(.element(element)) } else if root == nil { root = element }
    if let id = attributes["id"], named[id] == nil { named[id] = element }
    open.append(element)
  }

  func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
    if let element = open.popLast(), element.name == "style" { sheets.append(element.words) }
  }

  func parser(_ parser: XMLParser, foundCharacters text: String) {
    open.last?.children.append(.words(text))
  }

  func parser(_ parser: XMLParser, foundCDATA block: Data) {
    if let text = String(data: block, encoding: .utf8) { open.last?.children.append(.words(text)) }
  }
}

/// A length in the drawing's own units. A percentage needs what it is a part of.
enum VectorLength {
  private static let units: [(String, CGFloat)] = [
    ("px", 1), ("pt", 4.0 / 3), ("pc", 16), ("mm", 96 / 25.4), ("cm", 96 / 2.54), ("in", 96), ("rem", 16)
  ]

  static func read(_ words: String, of whole: CGFloat = 1, font: CGFloat = 16) -> CGFloat? {
    let text = words.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    var digits = text
    var scale: CGFloat = 1
    if text.hasSuffix("%") {
      digits = String(text.dropLast())
      scale = whole / 100
    } else if let unit = units.first(where: { text.hasSuffix($0.0) }) {
      digits = String(text.dropLast(unit.0.count))
      scale = unit.1
    } else if text.hasSuffix("em") {
      digits = String(text.dropLast(2))
      scale = font
    } else if text.hasSuffix("ex") {
      digits = String(text.dropLast(2))
      scale = font / 2
    }
    guard let value = Double(digits), value.isFinite else { return nil }
    return CGFloat(value) * scale
  }

  static func list(_ words: String) -> [CGFloat] {
    words.split { $0 == "," || $0.isWhitespace }.compactMap { read(String($0)) }
  }
}
