import Foundation

/// A team diagram written into a message, read as admin/src/lib/team-diagram.ts reads it.
struct ChatTeamDiagram: Equatable {
  struct Node: Equatable {
    let id: String
    let label: String
  }

  struct Link: Equatable {
    let from: String
    let to: String
    let label: String
    let temporary: Bool
  }

  let nodes: [Node]
  let links: [Link]

  private static let header = #"^(?:flowchart|graph)\s+(?:TD|TB|LR|RL|BT)\s*;?$"#
  private static let node = #"^([A-Za-z][A-Za-z0-9_-]*)(?:\[([^\]\r\n]*)\])?\s*"#
  private static let arrow = #"^(-->|-\.->)\s*(?:\|([^|]*)\|\s*)?"#

  /// Nil for anything but the small vocabulary the web draws; the source is shown instead.
  static func parse(_ source: String) -> ChatTeamDiagram? {
    guard source.utf16.count <= 30_000 else { return nil }
    let lines = trim(source).components(separatedBy: "\n")
    guard let first = lines.first, groups(trim(first), header) != nil else { return nil }
    var order: [String] = []
    var labels: [String: String] = [:]
    var links: [Link] = []
    func readNode(_ text: String) -> (id: String, rest: String)? {
      guard let match = groups(text, node), let id = match[1] else { return nil }
      var label = match[2].map(trim)
      if let quoted = label, quoted.hasPrefix("\""), quoted.hasSuffix("\"") {
        label = String(quoted.dropFirst().dropLast())
      }
      if let label, label.contains(where: { "<>`".contains($0) }) { return nil }
      if labels[id] == nil { order.append(id) }
      labels[id] = label ?? labels[id] ?? id
      return (id, trim(String(text.dropFirst((match[0] ?? "").count))))
    }
    for raw in lines.dropFirst() {
      var line = trim(raw)
      if line.hasSuffix(";") { line = trim(String(line.dropLast())) }
      if line.isEmpty || (line.hasPrefix("%%") && !line.hasPrefix("%%{")) { continue }
      guard var current = readNode(line) else { return nil }
      while !current.rest.isEmpty {
        guard let match = groups(current.rest, arrow),
          let target = readNode(String(current.rest.dropFirst((match[0] ?? "").count)))
        else { return nil }
        links.append(Link(from: current.id, to: target.id, label: match[2] ?? "", temporary: match[1] == "-.->"))
        current = target
      }
      if order.count > 100 || links.count > 200 { return nil }
    }
    guard !order.isEmpty else { return nil }
    return ChatTeamDiagram(nodes: order.map { Node(id: $0, label: labels[$0] ?? $0) }, links: links)
  }

  private static func trim(_ text: String) -> String {
    text.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  /// The match and its groups; a group that took no part is nil.
  private static func groups(_ text: String, _ pattern: String) -> [String?]? {
    guard let expression = try? NSRegularExpression(pattern: pattern),
      let match = expression.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
    else { return nil }
    return (0..<match.numberOfRanges).map { index in
      Range(match.range(at: index), in: text).map { String(text[$0]) }
    }
  }
}
