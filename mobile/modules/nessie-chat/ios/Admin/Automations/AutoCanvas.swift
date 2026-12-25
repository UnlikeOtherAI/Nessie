import NessieUI
import SwiftUI

/// The canvas both workflow designers draw on (`WorkflowCanvas.ts`). It gets names and places, never settings.
struct AutoCanvas: View {
  let steps: [AutoStep]
  let edges: [AutoEdge]
  /// Watchers of the run: they stand beside the steps and connect to nothing.
  var monitors: Set<String> = []
  var selected: String?
  var link: String?
  var locked = false
  let describe: (AutoStep) -> String
  let select: (String?) -> Void
  let selectLink: (String) -> Void
  let move: (String, CGPoint) -> Void
  let center: (CGPoint) -> Void
  /// A step, one of its outcomes, and the step it was dragged to.
  let connect: (String, String?, String?) -> Void

  private static let words = NessieWorkflowLabels(
    zoomOut: adminText("workflows.zoomOut"), zoomIn: adminText("workflows.zoomIn"),
    reset: adminText("workflows.mobile.reset"), fit: adminText("workflows.fitView"),
    connect: adminText("workflows.mobile.connect"))

  private func outcomes(_ step: AutoStep) -> [AutoClassifier.Outcome] {
    step.type == "classifier" ? AutoClassifier.ports(step.config) : []
  }

  private static func look(_ type: String) -> (NessieIconName, NessieTone) {
    switch type {
    case "trigger": return (.play, .warning)
    case "tool": return (.apps, .info)
    case "agent": return (.bot, .accent)
    case "classifier": return (.sparkles, .accent)
    default: return (.arrowRightLeft, .success)
    }
  }

  private var nodes: [NessieWorkflowNode] {
    steps.map { step -> NessieWorkflowNode in
      let ports = outcomes(step).map(\.name)
      let watching = monitors.contains(step.id)
      let look = Self.look(step.type)
      return NessieWorkflowNode(
        id: step.id, position: CGPoint(x: step.x, y: step.y), title: step.label, detail: describe(step),
        icon: look.0, tone: look.1, ports: ports, input: !watching && step.type != "trigger",
        output: !watching && (step.type != "classifier" || !ports.isEmpty), selected: step.id == selected)
    }
  }

  private var links: [NessieWorkflowLink] {
    edges.compactMap { edge -> NessieWorkflowLink? in
      guard let from = steps.first(where: { $0.id == edge.from }),
        let target = steps.first(where: { $0.id == edge.target }) else { return nil }
      let ports = outcomes(from)
      let port = ports.firstIndex { $0.id == edge.port } ?? 0
      let outcome = ports.indices.contains(port) ? ports[port].name : nil
      return NessieWorkflowLink(
        id: edge.id, source: from.id, target: target.id, port: port,
        label: Auto.joined([from.label, outcome, target.label], " → "), selected: edge.id == link)
    }
  }

  private func connected(_ id: String, _ port: Int, _ target: String?) {
    guard let step = steps.first(where: { $0.id == id }) else { return }
    let ports = outcomes(step)
    connect(id, ports.indices.contains(port) ? ports[port].id : nil, target)
  }

  var body: some View {
    NessieWorkflowCanvas(
      nodes: nodes, links: links, labels: Self.words, onSelect: select, onLink: selectLink,
      onMove: locked ? nil : move, onConnect: locked ? nil : connected, onCenter: center
    )
    .nessiePageMargin()
  }
}
