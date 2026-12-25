import Foundation

/// A step on a workflow's canvas (`WorkflowCanvasNode`).
struct AutoStep: Equatable, Identifiable {
  let id: String
  var label: String
  /// The whole of the step's input, with what this editor does not show.
  var config: ChatValue
  var meta: String?
  var source: String
  /// agent, classifier, tool, transform or trigger.
  let type: String
  var when: String?
  var x: Double
  var y: Double

  static let width = 208.0
  static let base = 56.0
  static let gapX = 96.0
  static let gapY = 40.0
  static let portRow = 26.0

  /// A classifier's card grows by one row for each path out, and one line when some of its outcomes stop.
  var height: Double {
    guard type == "classifier" else { return Self.base }
    let outcomes = AutoClassifier.outcomes(config)
    let ports = outcomes.filter { !$0.stops }.count
    return Self.base + Double(max(1, ports)) * Self.portRow + (outcomes.count > ports ? 22 : 0) + 8
  }

  /// Where a connection leaves the card.
  func output(_ port: String?) -> (x: Double, y: Double) {
    guard type == "classifier" else { return (x + Self.width, y + Self.base / 2) }
    let index = AutoClassifier.ports(config).firstIndex { $0.id == port } ?? 0
    return (x + Self.width, y + Self.base + Double(index) * Self.portRow + Self.portRow / 2)
  }
}

/// A connection. A classifier's leaves by one of its outcomes.
struct AutoEdge: Equatable, Identifiable {
  var id = UUID().uuidString.lowercased()
  let from: String
  var port: String?
  let target: String
}

/// Why a canvas cannot be saved, and at which step.
struct AutoCanvasRefusal: Error {
  let message: String
  var step: String?
}

/// The rules of the canvas: one connected tree that forks only at a classifier
/// (`canvas-structure.ts`, `geometry.ts`, `tree-layout.ts`).
enum AutoSteps {
  enum Shape {
    case empty
    /// In the order they run, with the outcome each runs on.
    case tree([AutoStep], branches: [String: ChatValue])
    case broken(AutoCanvasRefusal)
  }

  // MARK: Connecting

  static func allows(_ edge: AutoEdge, _ edges: [AutoEdge]) -> Bool {
    if edge.from == edge.target { return false }
    let taken = edges.contains { other in
      other.target == edge.target || other.from == edge.from && other.port == edge.port
    }
    if taken { return false }
    var seen: Set<String> = []
    var stack = [edge.target]
    while let id = stack.popLast() {
      if id == edge.from { return false }
      if seen.insert(id).inserted { stack += edges.filter { $0.from == id }.map(\.target) }
    }
    return true
  }

  /// A connection that left an outcome goes with the outcome.
  static func pruned(_ edges: [AutoEdge], _ steps: [AutoStep]) -> [AutoEdge] {
    let classifiers = steps.filter { $0.type == "classifier" }
    let ports = Dictionary(classifiers.map { step in
      (step.id, Set(AutoClassifier.ports(step.config).map(\.id)))
    }, uniquingKeysWith: { first, _ in first })
    return edges.filter { edge in
      guard let open = ports[edge.from] else { return true }
      return edge.port.map(open.contains) ?? false
    }
  }

  // MARK: The order they run in

  static func shape(_ steps: [AutoStep], _ edges: [AutoEdge]) -> Shape {
    guard !steps.isEmpty else { return .empty }
    let byID = Dictionary(steps.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let known = edges.filter { byID[$0.from] != nil && byID[$0.target] != nil }
    let entering = Dictionary(grouping: known, by: \.target)
    let leaving = Dictionary(grouping: known, by: \.from)
    for step in steps {
      if (entering[step.id]?.count ?? 0) > 1 {
        return broken(adminText("workflows.canvasError.mergeNamed", ["name": step.label]), step.id)
      }
      let out = leaving[step.id] ?? []
      if step.type == "classifier" {
        let ports = Set(AutoClassifier.ports(step.config).map(\.id))
        if out.contains(where: { edge in !(edge.port.map(ports.contains) ?? false) }) {
          return broken(adminText("workflows.canvasError.unknownOutcomeNamed", ["name": step.label]), step.id)
        }
      }
      if Set(out.map { $0.port ?? "" }).count != out.count || step.type != "classifier" && out.count > 1 {
        return broken(adminText("workflows.canvasError.fanOutNamed", ["name": step.label]), step.id)
      }
    }
    let starts = steps.filter { entering[$0.id] == nil }
    guard let first = starts.first else {
      return broken(adminText("workflows.canvasError.cycle"), steps.first?.id)
    }
    if starts.count > 1 { return broken(adminText("workflows.canvasError.disconnected"), starts[1].id) }
    var order: [AutoStep] = []
    var branches: [String: ChatValue] = [:]
    var pending: [(AutoStep, ChatValue?)] = [(first, nil)]
    while let (step, branch) = pending.popLast() {
      order.append(step)
      if let branch { branches[step.id] = branch }
      let out = leaving[step.id] ?? []
      guard step.type == "classifier" else {
        if let edge = out.first, let next = byID[edge.target] { pending.append((next, branch)) }
        continue
      }
      // Reversed, so the first outcome's whole path runs first.
      for port in AutoClassifier.ports(step.config).reversed() {
        guard let edge = out.first(where: { $0.port == port.id }), let next = byID[edge.target] else { continue }
        pending.append((next, .object(["outcome": .string(port.id), "step": .string(step.id)])))
      }
    }
    if order.count != steps.count {
      let seen = Set(order.map(\.id))
      return broken(adminText("workflows.canvasError.disconnected"), steps.first { !seen.contains($0.id) }?.id)
    }
    return .tree(order, branches: branches)
  }

  private static func broken(_ message: String, _ step: String?) -> Shape {
    .broken(AutoCanvasRefusal(message: message, step: step))
  }

  /// The steps whose output this one can use: those on its own path back to the start.
  static func upstream(_ all: [AutoStep], _ edges: [AutoEdge], of id: String) -> [AutoStep] {
    let steps = all.filter { $0.type != "trigger" }
    let known = Set(steps.map(\.id))
    let between = edges.filter { known.contains($0.from) && known.contains($0.target) }
    if between.isEmpty {
      guard let index = steps.firstIndex(where: { $0.id == id }) else { return [] }
      return Array(steps.prefix(index))
    }
    var found: [AutoStep] = []
    var seen: Set<String> = [id]
    var current = id
    while let edge = between.first(where: { $0.target == current }),
      let previous = steps.first(where: { $0.id == edge.from }), seen.insert(previous.id).inserted {
      found.insert(previous, at: 0)
      current = previous.id
    }
    return found
  }

  // MARK: Where they stand

  /// The free place nearest the middle of the view, in its column.
  static func place(_ center: CGPoint, among steps: [AutoStep], type: String) -> (x: Double, y: Double) {
    // Branch presets start with up to two rows under the card.
    let branching = ["classifier", "classify", "gate", "human_approval"].contains(type)
    let height = AutoStep.base + (branching ? 2 * AutoStep.portRow : 0)
    let x = (Double(center.x) - AutoStep.width / 2).rounded()
    let start = (Double(center.y) - AutoStep.base / 2).rounded()
    let column = steps.filter { abs($0.x - x) < AutoStep.width }.sorted { $0.y < $1.y }
    var below = start
    var above = start
    for step in column {
      let bottom = step.y + step.height
      if below < bottom, below + height > step.y { below = bottom + AutoStep.gapY }
    }
    for step in column.reversed() where above < step.y + step.height && above + height > step.y {
      above = step.y - height - AutoStep.gapY
    }
    return (x, below - start <= start - above ? below : above)
  }

  /// Positions for a tree nobody has laid out: left to right, each outcome on a row of its own.
  static func laidOut(_ steps: [AutoStep], _ edges: [AutoEdge]) -> [AutoStep] {
    let byID = Dictionary(steps.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let entered = Set(edges.map(\.target))
    var placed: [String: AutoStep] = [:]
    func children(_ step: AutoStep) -> [AutoStep] {
      let ports = step.type == "classifier" ? AutoClassifier.ports(step.config).map(\.id) : []
      func rank(_ edge: AutoEdge) -> Int { ports.firstIndex(of: edge.port ?? "") ?? -1 }
      return edges.filter { $0.from == step.id }.sorted { rank($0) < rank($1) }.compactMap { byID[$0.target] }
    }
    func put(_ step: AutoStep, _ depth: Int, _ top: Double) -> Double {
      if placed[step.id] != nil { return 0 }
      var next = step
      next.x = Double(depth) * (AutoStep.width + AutoStep.gapX)
      next.y = top
      placed[step.id] = next
      var cursor = top
      for child in children(step) {
        let used = put(child, depth + 1, cursor)
        if used > 0 { cursor += used + AutoStep.gapY }
      }
      return max(step.height, cursor - AutoStep.gapY - top)
    }
    var top = 0.0
    for step in steps.filter({ !entered.contains($0.id) }) + steps {
      let used = put(step, 0, top)
      if used > 0 { top += used + AutoStep.gapY }
    }
    return steps.map { placed[$0.id] ?? $0 }
  }
}
