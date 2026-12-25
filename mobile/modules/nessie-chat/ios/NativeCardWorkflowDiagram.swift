import Foundation
import NessieUI

/// A saved workflow: what starts it, its steps in order, and under a classifier where each answer leads
/// (the web canvas draws the same, WorkflowTemplatePreviewCanvas.tsx).
extension NativeCardDiagram {
  static func triggerName(_ trigger: ChatValue) -> String {
    for field in ["title", "name"] {
      let name = trigger[field].text.trimmingCharacters(in: .whitespacesAndNewlines)
      if !name.isEmpty { return name }
    }
    let kind = trigger["type"].text.isEmpty ? trigger["sourceId"].text : trigger["type"].text
    switch kind {
    case "event": return L("Event trigger")
    case "interval": return L("Interval trigger")
    case "manual": return L("Manual trigger")
    case "scheduled": return L("Scheduled trigger")
    case "webhook": return L("Webhook trigger")
    default: return L("Untitled trigger")
    }
  }

  static func workflow(_ template: ChatValue) -> NativeCardDiagram {
    let steps = template["graph"]["steps"].items
    let starts = template["triggers"].items.indices.map { "trigger-\($0)" }
    var nodes = template["triggers"].items.enumerated().map { index, trigger in
      NativeDiagramNode(id: "trigger-\(index)", name: triggerName(trigger))
    }
    nodes += steps.enumerated().map { index, step in
      let detail = title(step).isEmpty ? "" : typeName(step["type"].text)
      return NativeDiagramNode(id: step.id, name: "\(index + 1). \(stepName(step))", detail: detail)
    }
    // Only a tree needs its connections said; a plain chain reads in its numbered order.
    var edges: [NativeDiagramEdge] = []
    var arrows: [NessieDiagram.Link] = []
    if steps.contains(where: { $0["type"].text == "classify" }) {
      var last: [String: String] = [:]
      for step in steps {
        let branch = step["branch"]
        let path = branch == .null ? "" : branch["step"].text + "/" + branch["outcome"].text
        if let previous = last[path] {
          edges.append(NativeDiagramEdge(from: previous, text: "→ " + stepName(step)))
          arrows.append(NessieDiagram.Link(previous, step.id))
        } else if branch != .null {
          let classifier = steps.first { $0.id == branch["step"].text }
          let outcome = outcomeName(classifier?["input"] ?? .null, branch["outcome"].text)
          let lead = outcome.isEmpty ? "→ " : outcome + " → "
          edges.append(NativeDiagramEdge(from: branch["step"].text, text: lead + stepName(step)))
          arrows.append(NessieDiagram.Link(branch["step"].text, step.id, label: outcome))
        }
        last[path] = step.id
      }
      if let first = steps.first { arrows += starts.map { NessieDiagram.Link($0, first.id) } }
    } else {
      arrows = chain(starts, steps)
    }
    let asks = Set(steps.filter { $0["type"].text == "classify" }.map(\.id))
    let boxes = nodes.enumerated().map { index, node in
      NessieDiagram.Node(
        id: node.id, title: node.name, caption: node.detail,
        shape: index < starts.count ? .stadium : asks.contains(node.id) ? .hexagon : .rounded)
    }
    return NativeCardDiagram(
      picture: NessieDiagram(L("Workflow preview"), nodes: boxes, links: arrows), nodes: nodes, edges: edges)
  }

  /// The arrows a person drew in the designer, or the one chain the saved order runs in.
  private static func chain(_ starts: [String], _ steps: [ChatValue]) -> [NessieDiagram.Link] {
    let ids = starts + steps.map(\.id)
    let drawn = steps.flatMap { step in
      step["input"]["workflowDesigner"]["outgoingNodeIds"].items.map(\.text).filter(ids.contains)
        .map { NessieDiagram.Link(step.id, $0) }
    }
    return drawn.isEmpty ? zip(ids, ids.dropFirst()).map { NessieDiagram.Link($0, $1) } : drawn
  }

  private static func title(_ step: ChatValue) -> String {
    step["title"].text.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  private static func stepName(_ step: ChatValue) -> String {
    title(step).isEmpty ? typeName(step["type"].text) : title(step)
  }

  private static func typeName(_ type: String) -> String {
    switch type {
    case "agent_task": return L("Agent step")
    case "tool": return L("Tool step")
    case "tool_call": return L("Tool call")
    case "transform": return L("Transform")
    case "environment_launch": return L("Launch environment")
    case "message_send": return L("Send message")
    case "trigger": return L("Trigger")
    case "classify": return L("Classifier")
    default: return type.replacingOccurrences(of: "_", with: " ")
    }
  }

  /// The words of one classifier answer (`listWorkflowClassifierOutcomes`); an id is never shown.
  private static func outcomeName(_ input: ChatValue, _ outcome: String) -> String {
    if input["kind"].text == "yes_no" { return outcome == "yes" ? L("Yes") : L("No") }
    let named = input["options"].items + input["bands"].items
    if let found = named.first(where: { $0.id == outcome }) { return found["label"].text }
    return outcome == "unsure" ? L("Not sure") : ""
  }
}
