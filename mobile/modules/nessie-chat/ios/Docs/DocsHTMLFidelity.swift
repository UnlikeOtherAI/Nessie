import Foundation

/// Says whether a parsed document holds only what the writer here writes back. Anything else, such as an
/// alignment, a colour, an element with no block or an attribute the model drops, would be lost by a save, so
/// the document opens read-only.
enum DocsHTMLFidelity {
  private static let bare: Set<String> = [
    "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "hr", "br", "tbody", "thead", "tfoot", "tr",
    "colgroup", "label",
  ]
  private static let styles: Set<String> = ["strong", "b", "em", "i", "s", "strike", "del", "u"]
  /// Containers where loose words have no place.
  private static let structural: Set<String> = ["ul", "ol", "table", "tbody", "thead", "tfoot", "tr", "colgroup"]

  static func keeps(_ root: DocsElement) -> Bool { !root.dropped && walk(root) }

  private static func walk(_ element: DocsElement) -> Bool {
    for node in element.children {
      switch node {
      case .text(let value):
        if structural.contains(element.name), !blank(value) { return false }
      case .element(let child):
        if !allowed(child, in: element) || !walk(child) { return false }
      }
    }
    return true
  }

  private static func blank(_ value: String) -> Bool { value.allSatisfy { $0.isWhitespace } }

  private static func only(_ element: DocsElement, _ keys: Set<String>) -> Bool {
    element.attributes.keys.allSatisfy(keys.contains)
  }

  /// Whether every declaration of a `style` attribute is one the reader turns into something it writes.
  private static func styled(_ element: DocsElement, _ properties: Set<String>) -> Bool {
    guard let source = element.attribute("style") else { return true }
    return source.lowercased().split(separator: ";").allSatisfy { declaration in
      let parts = declaration.split(separator: ":", maxSplits: 1)
      let property = parts.first.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
      return property.isEmpty || properties.contains(property)
    }
  }

  private static func textStyle(_ element: DocsElement) -> Bool {
    only(element, ["style"])
      && styled(element, ["font-weight", "font-style", "text-decoration", "text-decoration-line"])
  }

  private static func allowed(_ element: DocsElement, in parent: DocsElement) -> Bool {
    let name = element.name
    if bare.contains(name) { return element.attributes.isEmpty }
    if styles.contains(name) { return textStyle(element) }
    switch name {
    case "code":
      let language = element.attribute("class") ?? "language-"
      return only(element, ["class"]) && language.hasPrefix("language-") && !language.contains(" ")
        && (parent.name == "pre" || element.attributes.isEmpty)
    case "ul":
      return only(element, ["data-type"]) && (element.attribute("data-type") ?? "taskList") == "taskList"
    case "ol": return only(element, ["start"])
    case "li":
      return only(element, ["data-type", "data-checked"])
        && (element.attribute("data-type") ?? "taskItem") == "taskItem"
    case "a": return link(element)
    case "span":
      if element.attribute("data-type") == "mention" { return only(element, ["data-type", "data-id", "data-label"]) }
      return textStyle(element)
    case "div": return division(element)
    case "input":
      return parent.name == "label" && element.attribute("type") == "checkbox"
        && only(element, ["type", "checked"])
    case "table", "col": return only(element, ["style"]) && styled(element, ["width", "min-width"])
    case "td", "th": return only(element, ["colspan", "rowspan", "colwidth"])
    case "img":
      return only(element, ["src", "alt", "title", "class"])
        && (element.attribute("class") ?? "max-w-full h-auto") == "max-w-full h-auto"
    default: return false
    }
  }

  private static func link(_ element: DocsElement) -> Bool {
    if let href = element.attribute("href") {
      return only(element, ["href", "target", "rel"]) && DocsHTMLReader.isAllowedLink(href)
    }
    let classes = element.classes.allSatisfy { $0 == "kb-wikilink" || $0 == "kb-wikilink-unresolved" }
    let named = element.attribute("data-kb-page-id") != nil || element.attribute("data-kb-unresolved-title") != nil
    return named && classes && only(element, ["data-kb-page-id", "data-kb-unresolved-title", "class"])
  }

  /// A plain `div` is only a container, which the web editor reads the same way.
  private static func division(_ element: DocsElement) -> Bool {
    if element.attribute("data-dashboard-embed-id") != nil {
      return only(element, ["data-dashboard-embed-id"]) && blank(element.text)
    }
    if element.attribute("class") == "tableWrapper" { return only(element, ["class"]) }
    return element.attributes.isEmpty
  }
}
