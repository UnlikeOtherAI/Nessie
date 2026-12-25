import NessieUI
import SwiftUI

let diagramSample = NessieDiagram(
  "How a request is handled",
  nodes: [
    .init(id: "mail", title: "New email", shape: .stadium),
    .init(id: "sort", title: "Needs a person?", shape: .diamond),
    .init(id: "lead", title: "Support lead", caption: "Plans the answer", tone: .success, opens: true, group: "team"),
    .init(id: "writer", title: "Writer", caption: "Drafts it", dashed: true, group: "team"),
    .init(id: "crm", title: "Customer record", shape: .cylinder, tone: .warning)
  ],
  links: [
    .init("mail", "sort"), .init("sort", "lead", label: "Yes"), .init("sort", "crm", label: "No"),
    .init("lead", "writer", line: .dotted), .init("writer", "crm", label: "Saves", head: .circle)
  ],
  groups: [.init(id: "team", title: "Support team")]
)

/// The same picture in the ways it stands in a screen.
struct DiagramSpecimens: View {
  private var sideways: NessieDiagram {
    var diagram = diagramSample
    diagram.direction = .rightward
    return diagram
  }

  var body: some View {
    Specimen("NessieWorkflowCanvas · diagram", "Fitted to the column: boxes place themselves.") {
      NessieWorkflowCanvas(diagram: diagramSample, labels: workflowLabels, onOpen: { _ in }, onExpand: {})
    }
    Specimen("NessieWorkflowCanvas · explorable", "Opened larger: drag to move, pinch to zoom.") {
      NessieWorkflowCanvas(diagram: sideways, style: .explorable, labels: workflowLabels, onOpen: { _ in })
        .frame(height: NessieSize.workflowHeight)
    }
  }
}
