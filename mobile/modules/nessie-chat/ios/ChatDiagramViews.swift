import NessieUI
import SwiftUI

/// A proposed team drawn as the web draws it, with the web's note that nothing is saved.
struct ChatTeamDiagramView: View {
  @EnvironmentObject private var palette: ChatPalette
  let diagram: ChatTeamDiagram

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(L("Proposed · not saved")).font(.caption2).foregroundStyle(palette.textMuted)
      picture
      Text(NativeCardDiagram.legend(temporary: diagram.links.contains(where: \.temporary)))
        .font(.caption2).foregroundStyle(palette.textMuted)
    }
  }

  private var picture: NativeCardDiagram {
    var names: [String: String] = [:]
    for node in diagram.nodes { names[node.id] = node.label }
    let edges = diagram.links.map { link -> NativeDiagramEdge in
      let words = link.temporary ? L("Starts temporary worker %@") : L("Assigns work to %@")
      let label = link.label.isEmpty ? "" : " — " + link.label
      return NativeDiagramEdge(from: link.from, text: String(format: words, names[link.to] ?? "") + label)
    }
    let boxes = diagram.nodes.map { node -> NessieDiagram.Node in
      // A label is a name and what the agent does, split at the first colon.
      let parts = node.label.range(of: ": ")
      return NessieDiagram.Node(
        id: node.id, title: parts.map { String(node.label[..<$0.lowerBound]) } ?? node.label,
        caption: parts.map { String(node.label[$0.upperBound...]) } ?? "")
    }
    let arrows = diagram.links.map {
      NessieDiagram.Link($0.from, $0.to, label: $0.label, line: $0.temporary ? .dotted : .solid)
    }
    return NativeCardDiagram(
      picture: NessieDiagram(L("Sub-agents"), nodes: boxes, links: arrows),
      nodes: diagram.nodes.map { NativeDiagramNode(id: $0.id, name: $0.label) }, edges: edges)
  }
}

extension NativeCardDiagram {
  /// Any other flowchart, with neutral words: its arrows need not mean handing work over.
  static func flowchart(_ chart: ChatFlowchart) -> NativeCardDiagram {
    var names: [String: String] = [:]
    for node in chart.nodes { names[node.id] = node.label }
    for group in chart.groups { names[group.id] = group.title }
    let seen = chart.links.filter { $0.line != "hidden" }
    let edges = seen.map { link -> NativeDiagramEdge in
      let target = names[link.into] ?? link.into
      return NativeDiagramEdge(from: link.from, text: link.label.isEmpty ? "→ " + target : link.label + " → " + target)
    }
    // A group is listed only when an arrow leaves it; its own nodes name it otherwise.
    let leaving = chart.groups.filter { group in seen.contains { $0.from == group.id } }
    let nodes = chart.nodes.map { node in
      NativeDiagramNode(id: node.id, name: node.label, detail: node.group.flatMap { names[$0] } ?? "")
    } + leaving.map { NativeDiagramNode(id: $0.id, name: $0.title) }
    return NativeCardDiagram(picture: picture(chart), nodes: nodes, edges: edges)
  }

  private static func picture(_ chart: ChatFlowchart) -> NessieDiagram {
    typealias Picture = NessieDiagram
    return Picture(
      L("Diagram"), direction: Picture.Direction(rawValue: chart.direction) ?? .downward,
      nodes: chart.nodes.map {
        Picture.Node(
          id: $0.id, title: $0.label, shape: Picture.Shape(rawValue: $0.shape) ?? .rectangle, group: $0.group)
      },
      links: chart.links.map {
        Picture.Link(
          $0.from, $0.into, label: $0.label, line: Picture.Line(rawValue: $0.line) ?? .solid,
          head: Picture.Tip(rawValue: $0.head) ?? .arrow, tail: Picture.Tip(rawValue: $0.tail) ?? Picture.Tip.none)
      },
      groups: chart.groups.map { group in
        Picture.Group(
          id: group.id, title: group.title, parent: group.parent,
          direction: group.direction.flatMap { Picture.Direction(rawValue: $0) })
      })
  }
}
