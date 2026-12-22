import NessieUI
import SwiftUI

struct AdminWorkflowEvent: Encodable {
  enum CodingKeys: String, CodingKey {
    case action, id, port, target
    case pointX = "x"
    case pointY = "y"
  }
  let action: String
  var id: String?
  var pointX: CGFloat?
  var pointY: CGFloat?
  var port: Int?
  var target: String?
}

struct AdminWorkflowCanvas: View {
  let item: AdminSnapshot.Item
  let diagram: AdminSnapshot.Diagram
  let send: (AdminWorkflowEvent) -> Void

  private var labels: NessieWorkflowLabels {
    let words = item.words ?? [:]
    return NessieWorkflowLabels(
      zoomOut: words["zoomOut"] ?? "", zoomIn: words["zoomIn"] ?? "", reset: words["reset"] ?? "",
      fit: words["fit"] ?? "", connect: words["connect"] ?? ""
    )
  }

  private var nodes: [NessieWorkflowNode] {
    diagram.nodes.map { node in
      NessieWorkflowNode(
        id: node.id, position: CGPoint(x: node.x, y: node.y), title: node.title, detail: node.detail,
        icon: NessieIconName(rawValue: node.icon) ?? .play, tone: NessieTone(rawValue: node.tone) ?? .accent,
        ports: node.ports, input: node.input, output: node.output, selected: node.selected
      )
    }
  }

  private var links: [NessieWorkflowLink] {
    diagram.links.map { link in
      NessieWorkflowLink(id: link.id, source: link.source, target: link.target, port: link.port,
                         label: link.label, selected: link.selected)
    }
  }

  var body: some View {
    let readOnly = item.disabled == true
    NessieWorkflowCanvas(
      nodes: nodes, links: links, labels: labels, panOnly: item.checked == true,
      onSelect: { send(AdminWorkflowEvent(action: $0 == nil ? "clear" : "select", id: $0)) },
      onLink: { send(AdminWorkflowEvent(action: "link", id: $0)) },
      onMove: readOnly ? nil : { send(AdminWorkflowEvent(action: "move", id: $0, pointX: $1.x, pointY: $1.y)) },
      onConnect: readOnly ? nil : { send(AdminWorkflowEvent(action: "connect", id: $0, port: $1, target: $2)) },
      onCenter: { send(AdminWorkflowEvent(action: "center", pointX: $0.x, pointY: $0.y)) }
    )
  }
}
