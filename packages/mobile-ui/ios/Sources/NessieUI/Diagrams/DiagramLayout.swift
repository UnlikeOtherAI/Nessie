import CoreGraphics

/// Where everything in a diagram stands, in points before any zoom.
struct DiagramLayout: Equatable {
  /// An arrow: where it starts, then curves of two control points and an end.
  struct Route: Equatable {
    let link: Int
    var points: [CGPoint]
    var label: CGRect?
  }

  struct Frame: Equatable {
    let id: String
    var rect: CGRect
  }

  var nodes: [String: CGRect] = [:]
  /// Outer groups first, so an inner one is drawn on top.
  var groups: [Frame] = []
  var routes: [Route] = []
  var size: CGSize = .zero

  /// The words' own sizes. The host measures; the layout only places.
  struct Sizes {
    var nodes: [String: CGSize]
    var labels: [Int: CGSize]
    var groups: [String: CGSize]
  }

  mutating func add(_ other: DiagramLayout, at origin: CGPoint) {
    for (id, rect) in other.nodes { nodes[id] = rect.offsetBy(dx: origin.x, dy: origin.y) }
    groups += other.groups.map { Frame(id: $0.id, rect: $0.rect.offsetBy(dx: origin.x, dy: origin.y)) }
    routes += other.routes.map { route in
      Route(link: route.link, points: route.points.map { CGPoint(x: $0.x + origin.x, y: $0.y + origin.y) },
            label: route.label?.offsetBy(dx: origin.x, dy: origin.y))
    }
  }

  func rect(of id: String) -> CGRect? { nodes[id] ?? groups.first { $0.id == id }?.rect }
}

/// Lays out one level at a time: a group is laid out by itself, then stands as one box in the level around it.
struct DiagramPlacer {
  static let groupPadding = NessieSpace.s16
  static let loop = NessieSpace.s32

  let diagram: NessieDiagram
  let sizes: DiagramLayout.Sizes
  private let parents: [String: String]
  /// Links by the level that holds both of their ends; the outermost level is "".
  private let links: [String: [DiagramGraph.Edge]]

  static func layout(_ diagram: NessieDiagram, sizes: DiagramLayout.Sizes) -> DiagramLayout {
    DiagramPlacer(diagram: diagram, sizes: sizes).level("", direction: diagram.direction)
  }

  private init(diagram: NessieDiagram, sizes: DiagramLayout.Sizes) {
    self.diagram = diagram
    self.sizes = sizes
    var parents: [String: String] = [:]
    let known = Set(diagram.groups.map(\.id))
    for group in diagram.groups { parents[group.id] = group.parent.flatMap { known.contains($0) ? $0 : nil } ?? "" }
    for group in diagram.groups {
      // A group that would hold itself stands at the outermost level instead.
      var above = parents[group.id] ?? ""
      var seen: Set<String> = [group.id]
      while !above.isEmpty {
        if !seen.insert(above).inserted {
          parents[group.id] = ""
          break
        }
        above = parents[above] ?? ""
      }
    }
    for node in diagram.nodes { parents[node.id] = node.group.flatMap { known.contains($0) ? $0 : nil } ?? "" }
    self.parents = parents
    var links: [String: [DiagramGraph.Edge]] = [:]
    for (index, link) in diagram.links.enumerated() {
      guard parents[link.source] != nil, parents[link.target] != nil else { continue }
      let from = Self.chain(link.source, parents)
      let into = Self.chain(link.target, parents)
      let levels = Set(into.map { parents[$0] ?? "" })
      guard let start = from.first(where: { levels.contains(parents[$0] ?? "") }),
            let end = into.first(where: { parents[$0] == parents[start] }) else { continue }
      if start == end && link.source != link.target { continue }
      links[parents[start] ?? "", default: []].append(DiagramGraph.Edge(
        link: index, source: start, target: end, label: sizes.labels[index] ?? .zero))
    }
    self.links = links
  }

  /// The thing itself, then every group around it.
  private static func chain(_ id: String, _ parents: [String: String]) -> [String] {
    var found = [id]
    while let above = parents[found[found.count - 1]], !above.isEmpty { found.append(above) }
    return found
  }

  private func level(_ scope: String, direction: NessieDiagram.Direction) -> DiagramLayout {
    var inner: [String: DiagramLayout] = [:]
    var items: [DiagramGraph.Item] = []
    let edges = links[scope] ?? []
    let loops = Dictionary(grouping: edges.filter { $0.source == $0.target }, by: \.source)
    func add(_ id: String, _ size: CGSize) {
      let room = loops[id].map { all in 2 * (Self.loop + (all.map(\.label.width).max() ?? 0)) } ?? 0
      items.append(DiagramGraph.Item(id: id, size: size, room: room))
    }
    for node in diagram.nodes where parents[node.id] == scope { add(node.id, sizes.nodes[node.id] ?? .zero) }
    for group in diagram.groups where parents[group.id] == scope {
      let content = level(group.id, direction: group.direction ?? direction)
      inner[group.id] = content
      let title = sizes.groups[group.id] ?? .zero
      add(group.id, CGSize(width: max(content.size.width, title.width) + 2 * Self.groupPadding,
                           height: content.size.height + title.height + 2 * Self.groupPadding))
    }
    let graph = DiagramGraph(items: items, edges: edges, direction: direction)
    let placed = graph.place()
    var layout = DiagramLayout(size: placed.size)
    for item in items {
      guard let rect = placed.rects[item.id] else { continue }
      if let content = inner[item.id] {
        layout.groups.append(DiagramLayout.Frame(id: item.id, rect: rect))
        layout.add(content, at: CGPoint(
          x: rect.midX - content.size.width / 2, y: rect.maxY - Self.groupPadding - content.size.height))
      } else {
        layout.nodes[item.id] = rect
      }
    }
    for edge in edges {
      let link = diagram.links[edge.link]
      guard let from = layout.rect(of: link.source), let into = layout.rect(of: link.target) else { continue }
      layout.routes.append(edge.source == edge.target
        ? Self.loop(edge, around: from) : graph.route(edge, from: from, to: into, placed: placed))
    }
    return layout
  }

  /// An arrow from a box back to itself, on its right side.
  private static func loop(_ edge: DiagramGraph.Edge, around rect: CGRect) -> DiagramLayout.Route {
    let top = CGPoint(x: rect.maxX, y: rect.midY - rect.height / 4)
    let bottom = CGPoint(x: rect.maxX, y: rect.midY + rect.height / 4)
    let label = edge.label.width > 0
      ? CGRect(x: rect.maxX + loop * 0.8, y: rect.midY - edge.label.height / 2,
               width: edge.label.width, height: edge.label.height) : nil
    return DiagramLayout.Route(link: edge.link, points: [
      top, CGPoint(x: top.x + loop, y: top.y), CGPoint(x: bottom.x + loop, y: bottom.y), bottom
    ], label: label)
  }
}
