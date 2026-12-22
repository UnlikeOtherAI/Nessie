import NessieUI
import SwiftUI

let workflowLabels = NessieWorkflowLabels(
  zoomOut: "Zoom out", zoomIn: "Zoom in", reset: "Reset zoom", fit: "Fit workflow", connect: "Connect"
)

/// A diagram and its inspector share the selection. Only releasing a step changes its position.
struct WorkflowExample: View {
  @State private var selected: String? = "sort"
  @State private var pending: Int?
  @State private var positions = [
    "sort": CGPoint.zero, "reply": CGPoint(x: 304, y: -60), "check": CGPoint(x: 304, y: 112)
  ]
  @State private var targets = ["reply", "check"]

  var body: some View {
    let nodes = [
      NessieWorkflowNode(id: "sort", position: positions["sort"] ?? .zero, title: "Sort the request",
                         detail: "Classify", icon: .sparkles, ports: ["Delivery", "Other"],
                         input: false, selected: selected == "sort"),
      NessieWorkflowNode(id: "reply", position: positions["reply"] ?? .zero, title: "Send an update",
                         icon: .send, tone: .success, output: false, selected: selected == "reply"),
      NessieWorkflowNode(id: "check", position: positions["check"] ?? .zero, title: "Ask the team",
                         icon: .checklist, tone: .warning, output: false, selected: selected == "check")
    ]
    let links = targets.enumerated().map { index, id in
      NessieWorkflowLink(id: "path-\(index)", source: "sort", target: id, port: index,
                         label: index == 0 ? "Delivery" : "Other", selected: selected == "path-\(index)")
    }
    NessieScreen(surface: .grouped) {
      NessiePageHeader("Customer requests", subtitle: "Drag a step or connect an outcome to a step.")
      NessieWorkflowCanvas(
        nodes: nodes, links: links, labels: workflowLabels,
        onSelect: { id in
          if let pending, let id, id != "sort" { targets[pending] = id }
          pending = nil
          selected = id
        },
        onLink: { pending = nil; selected = $0 },
        onMove: { id, point in positions[id] = point; selected = id },
        onConnect: { _, index, target in
          if let target { targets[index] = target }
          pending = target == nil ? index : nil
        }
      ).nessiePageMargin()
      NessieSection(pending == nil ? "Steps" : "Choose the next step") {
        ForEach(nodes) { node in
          NessieListRow(node.id == "sort" ? "Sort the request" : node.id == "reply" ? "Send an update" : "Ask the team",
                        subtitle: selected == node.id ? "Selected" : nil) {
            if let pending, node.id != "sort" { targets[pending] = node.id }
            pending = nil
            selected = node.id
          }
        }
      }
    }
  }
}
