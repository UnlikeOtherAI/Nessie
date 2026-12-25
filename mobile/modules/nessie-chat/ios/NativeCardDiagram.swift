import NessieUI
import SwiftUI

/// A node of a team or workflow picture, read as words.
struct NativeDiagramNode {
  let id: String
  let name: String
  var detail = ""
  var path: String?
}

/// What leaves a node: the relationship in words, and what it is for.
struct NativeDiagramEdge {
  let from: String
  let text: String
  var detail = ""
}

/// A drawn picture, a larger copy of it, and the same content as a readable list: each node with what it does,
/// then whom it hands to. Ids are never shown. A person who hears the screen gets the list first.
struct NativeCardDiagram: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.accessibilityVoiceOverEnabled) private var spoken
  @State private var chosen: Bool?
  @State private var expanded = false
  let picture: NessieDiagram
  let nodes: [NativeDiagramNode]
  let edges: [NativeDiagramEdge]
  var navigate: ((String) -> Void)?

  private var listed: Bool { chosen ?? spoken }

  static var labels: NessieWorkflowLabels {
    NessieWorkflowLabels(
      zoomOut: L("Zoom out"), zoomIn: L("Zoom in"), reset: L("Actual size"), fit: L("Fit to screen"), connect: "")
  }

  var body: some View {
    if !picture.nodes.isEmpty {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        if listed {
          list
        } else {
          NessieWorkflowCanvas(diagram: picture, labels: Self.labels, onOpen: open, onExpand: { expanded = true })
        }
        NessieButtonRow {
          if !listed { NessieButton(L("Expand diagram"), size: .compact) { expanded = true } }
          NessieButton(listed ? L("Show as diagram") : L("Show as list"), variant: .plain, size: .compact) {
            chosen = !listed
          }
        }
      }
      .nessieSheet(picture.name, isPresented: $expanded, size: .large, scrolls: false) {
        NessieWorkflowCanvas(diagram: picture, style: .explorable, labels: Self.labels, onOpen: open)
      }
    }
  }

  private func open(_ id: String) {
    guard let path = nodes.first(where: { $0.id == id })?.path, let navigate else { return }
    expanded = false
    navigate(path)
  }

  private var list: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(Array(nodes.enumerated()), id: \.offset) { _, node in
        NessieInset { row(node) }
      }
    }
  }

  @ViewBuilder private func row(_ node: NativeDiagramNode) -> some View {
    if let path = node.path, let navigate {
      ChatCardLink(title: node.name) { navigate(path) }
    } else {
      Text(node.name).font(.subheadline.weight(.semibold)).foregroundStyle(palette.text)
    }
    if !node.detail.isEmpty { Text(node.detail).font(.caption).foregroundStyle(palette.textMuted) }
    ForEach(Array(edges.filter { $0.from == node.id }.enumerated()), id: \.offset) { _, edge in
      Text(edge.text).font(.caption).foregroundStyle(palette.text)
      if !edge.detail.isEmpty { Text(edge.detail).font(.caption2).foregroundStyle(palette.textMuted) }
    }
  }
}

extension NativeCardDiagram {
  /// A specialist team (`AgentSpecialistGraph`), as admin/src/lib/specialist-team-diagram.ts draws it.
  static func team(_ graph: ChatValue, navigate: ((String) -> Void)? = nil) -> NativeCardDiagram {
    let root = graph["rootAgentId"].text
    let job = graph["rootRunId"].text
    var names: [String: String] = [:]
    var boxes: [NessieDiagram.Node] = []
    var arrows: [NessieDiagram.Link] = []
    let nodes = graph["nodes"].items.map { node -> NativeDiagramNode in
      let id = node["agentId"].text
      let temporary = node["temporary"].yes
      let label = temporary ? L("Temporary") + ": " + node["name"].text : node["name"].text
      names[id] = label
      var path = "/admin/agents/" + id + "?tab=sub-agents"
      if id == root, !job.isEmpty { path += "&job=" + chatCardQuery(job) }
      if temporary, !node["runId"].text.isEmpty { path = "/admin/agents/" + root + "?tab=activity" }
      let role = node["role"].text
      boxes.append(NessieDiagram.Node(id: id, title: label, caption: role, dashed: temporary, opens: navigate != nil))
      return NativeDiagramNode(id: id, name: role.isEmpty ? label : label + ": " + role, path: path)
    }
    let edges = graph["edges"].items.compactMap { edge -> NativeDiagramEdge? in
      guard let target = names[edge["specialistAgentId"].text] else { return nil }
      let words = edge["temporary"].yes ? L("Starts temporary worker %@") : L("Assigns work to %@")
      let disabled = edge["enabled"] == .flag(false) ? L("Disabled") : ""
      let off = disabled.isEmpty ? "" : " — " + disabled
      arrows.append(NessieDiagram.Link(
        edge["coordinatorAgentId"].text, edge["specialistAgentId"].text, label: disabled,
        line: edge["temporary"].yes ? .dotted : .solid))
      return NativeDiagramEdge(from: edge["coordinatorAgentId"].text, text: String(format: words, target) + off)
    }
    return NativeCardDiagram(
      picture: NessieDiagram(L("Sub-agents"), nodes: boxes, links: arrows), nodes: nodes, edges: edges,
      navigate: navigate)
  }

  /// What the arrows of a team mean; a dashed one is explained only where one is drawn.
  static func legend(temporary: Bool) -> String {
    let words = L("An arrow points from an agent to a sub-agent it hands work to.")
    return temporary ? words + " " + L("A dashed arrow is a temporary helper started for one job.") : words
  }

  /// The proposed operating plan on an agent card (`AgentCardDiagram`). Its boxes are tinted by readiness.
  static func plan(_ diagram: ChatValue) -> NativeCardDiagram {
    var names: [String: String] = [:]
    var boxes: [NessieDiagram.Node] = []
    var arrows: [NessieDiagram.Link] = []
    let nodes = diagram["nodes"].items.map { node -> NativeDiagramNode in
      let kind = node["kind"].text == "system" ? node["systemScope"].text : node["kind"].text
      names[node.id] = node["label"].text
      let state = [kindName(kind), statusName(node["status"].text)].joined(separator: " · ")
      let name = node["label"].text + " · " + state
      let shape: NessieDiagram.Shape = kind == "agent" ? .rounded
        : ["internal", "external"].contains(kind) ? .rectangle : .stadium
      boxes.append(NessieDiagram.Node(
        id: node.id, title: node["label"].text, caption: state, shape: shape, tone: tone(node["status"].text)))
      return NativeDiagramNode(id: node.id, name: name, detail: node["detail"].text)
    }
    let edges = diagram["edges"].items.map { edge -> NativeDiagramEdge in
      let relation = relationName(edge["kind"].text)
      let label = "\(relation): \(edge["label"].text) · " + statusName(edge["status"].text)
      let words = "\(relation) → \(names[edge["to"].text] ?? "") — " + label
      arrows.append(NessieDiagram.Link(edge["from"].text, edge["to"].text, label: label))
      return NativeDiagramEdge(from: edge["from"].text, text: words, detail: edge["detail"].text)
    }
    return NativeCardDiagram(
      picture: NessieDiagram(L("Proposed operating plan"), nodes: boxes, links: arrows), nodes: nodes, edges: edges)
  }

  private static func tone(_ status: String) -> NessieTone? {
    switch status {
    case "ready": return .success
    case "needs_setup": return .warning
    default: return nil
    }
  }

  private static func kindName(_ kind: String) -> String {
    switch kind {
    case "agent": return L("Agent")
    case "internal": return L("Internal system")
    case "external": return L("External system")
    default: return L("Trigger")
    }
  }

  private static func statusName(_ status: String) -> String {
    switch status {
    case "ready": return L("Ready")
    case "needs_setup": return L("Needs setup")
    default: return L("Unverified")
    }
  }

  private static func relationName(_ kind: String) -> String {
    switch kind {
    case "delegation": return L("Delegates")
    case "read": return L("Reads")
    case "write": return L("Writes")
    case "sync": return L("Synchronises")
    default: return L("Activates")
    }
  }
}
