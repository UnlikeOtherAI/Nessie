import SwiftUI

/// A workflow or a diagram on a canvas.
///
/// With `nodes` it is an editor: pan and zoom stay on device, the host owns the graph, validates connections and
/// saves a drag only on release. With a `diagram` it is a picture to read: the canvas places the boxes itself.
public struct NessieWorkflowCanvas: View {
  private let nodes: [NessieWorkflowNode]
  private let links: [NessieWorkflowLink]
  private let labels: NessieWorkflowLabels
  private let picture: DiagramCanvas?
  private let panOnly: Bool
  private let onSelect: (String?) -> Void
  private let onLink: (String) -> Void
  private let onMove: ((String, CGPoint) -> Void)?
  private let onConnect: ((String, Int, String?) -> Void)?
  private let onCenter: ((CGPoint) -> Void)?
  @Environment(\.nessiePalette) private var palette
  @State private var viewport = WorkflowViewport()
  @State private var start: WorkflowViewport?
  @GestureState private var pinching = false
  @State private var moving: NessieWorkflowNode?
  @State private var wire: (CGPoint, CGPoint)?
  @GestureState private var touching = false

  public init(
    nodes: [NessieWorkflowNode], links: [NessieWorkflowLink], labels: NessieWorkflowLabels,
    panOnly: Bool = false, onSelect: @escaping (String?) -> Void, onLink: @escaping (String) -> Void,
    onMove: ((String, CGPoint) -> Void)? = nil, onConnect: ((String, Int, String?) -> Void)? = nil,
    onCenter: ((CGPoint) -> Void)? = nil
  ) {
    self.nodes = nodes
    self.links = links
    self.labels = labels
    self.picture = nil
    self.panOnly = panOnly
    self.onSelect = onSelect
    self.onLink = onLink
    self.onMove = onMove
    self.onConnect = onConnect
    self.onCenter = onCenter
  }

  /// `onOpen` gets the id of a tapped node that `opens`; `onExpand` answers a tap anywhere else on a fitted picture.
  public init(
    diagram: NessieDiagram, style: NessieDiagramStyle = .fitted, labels: NessieWorkflowLabels,
    onOpen: ((String) -> Void)? = nil, onExpand: (() -> Void)? = nil
  ) {
    nodes = []
    links = []
    self.labels = labels
    picture = DiagramCanvas(diagram: diagram, style: style, labels: labels, onOpen: onOpen, onExpand: onExpand)
    panOnly = true
    onSelect = { _ in }
    onLink = { _ in }
    onMove = nil
    onConnect = nil
    onCenter = nil
  }

  public var body: some View {
    if let picture { picture } else { editor }
  }

  private var editor: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      GeometryReader { proxy in
        let size = proxy.size
        let center = CGPoint(x: size.width / 2, y: size.height / 2)
        VStack(alignment: .leading, spacing: NessieSpace.s0) {
          diagram(size)
            .frame(width: size.width, height: size.height)
            .clipped()
            .highPriorityGesture(drag)
            .simultaneousGesture(magnify(size))
          WorkflowZoomBar(viewport: $viewport, labels: labels, center: center) { viewport = .fit(nodes, size: size) }
        }
        .onChange(of: size, initial: true) { _, next in viewport = .fit(nodes, size: next) }
        .onChange(of: nodes.isEmpty) { _, _ in viewport = .fit(nodes, size: size) }
        .onChange(of: viewport.world(center), initial: true) { _, point in
          if start == nil && !pinching { onCenter?(point) }
        }
        .onChange(of: touching) { _, active in
          if !active && !pinching { clearGesture(); onCenter?(viewport.world(center)) }
        }
        .onChange(of: pinching) { _, active in
          if !active { clearGesture(); onCenter?(viewport.world(center)) }
        }
      }
      .frame(height: NessieSize.workflowHeight)
    }
    .padding(.bottom, NessieSize.touchTarget)
    .background(palette.surfaceRaised)
    .clipShape(RoundedRectangle(cornerRadius: NessieRadius.lg))
  }

  private func diagram(_ size: CGSize) -> some View {
    let visible = nodes.map { node in moving.flatMap { $0.id == node.id ? $0 : nil } ?? node }
    let byId = Dictionary(visible.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    let wires = links.compactMap { link -> WorkflowWire? in
      guard let source = byId[link.source], let target = byId[link.target] else { return nil }
      return WorkflowWire(link: link, start: viewport.screen(source.anchor(link.port)),
                          end: viewport.screen(target.anchor(nil)))
    }
    return ZStack(alignment: .topLeading) {
      floor(wires)
        .contentShape(Rectangle())
        .onTapGesture { onSelect(nil) }
      ForEach(wires) { edge in
        Button { onLink(edge.id) } label: {
          NessieIcon(.arrowRight, size: .sm)
            .foregroundStyle(edge.link.selected ? palette.accent : palette.inkMuted)
            .background(palette.surface, in: Circle())
            .frame(width: NessieSize.touchTarget, height: NessieSize.touchTarget)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(edge.link.label)
        .position(edge.middle)
      }
      ForEach(visible) { node in
        let middle = CGPoint(x: node.bounds.midX, y: node.bounds.midY)
        card(node)
          .scaleEffect(viewport.zoom)
          .position(viewport.screen(middle))
      }
    }
    .frame(width: size.width, height: size.height)
  }

  private func floor(_ wires: [WorkflowWire]) -> some View {
    Canvas { context, size in
      let pitch = NessieSpace.s24 * viewport.zoom
      let origin = viewport.offset
      for x in stride(from: origin.x.truncatingRemainder(dividingBy: pitch), to: size.width, by: pitch) {
        for y in stride(from: origin.y.truncatingRemainder(dividingBy: pitch), to: size.height, by: pitch) {
          let dot = CGRect(x: x, y: y, width: NessieSpace.s2, height: NessieSpace.s2)
          context.fill(Path(ellipseIn: dot), with: .color(palette.border))
        }
      }
      for edge in wires {
        let color = edge.link.selected ? palette.accent : palette.inkSubtle
        context.stroke(edge.path(), with: .color(color),
                       lineWidth: edge.link.selected ? NessieSize.focusRing : NessieSpace.s2)
      }
      if let wire {
        var path = Path()
        path.move(to: wire.0)
        path.addLine(to: wire.1)
        context.stroke(path, with: .color(palette.accent), lineWidth: NessieSpace.s2)
      }
    }
    .background(palette.surfaceSunken)
  }

  private func card(_ node: NessieWorkflowNode) -> some View {
    let shape = RoundedRectangle(cornerRadius: NessieRadius.md)
    return VStack(alignment: .leading, spacing: NessieSpace.s0) {
      HStack(spacing: NessieSpace.s8) {
        NessieIcon(node.icon, size: .sm)
          .foregroundStyle(node.tone.fill(palette))
          .padding(NessieSpace.s6)
          .background(node.tone.soft(palette), in: RoundedRectangle(cornerRadius: NessieRadius.sm))
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          Text(node.title).nessieText(.labelStrong)
          if !node.detail.isEmpty { Text(node.detail).nessieText(.caption).foregroundStyle(palette.inkMuted) }
        }
        .lineLimit(1)
        Spacer(minLength: 0)
      }
      .padding(.horizontal, NessieSpace.s12)
      .frame(height: NessieSize.workflowHeader)
      ForEach(node.ports.indices, id: \.self) { index in
        Text(node.ports[index]).nessieText(.caption).lineLimit(1)
          .padding(.horizontal, NessieSpace.s12)
          .frame(height: NessieSize.workflowPort)
      }
    }
    .frame(width: node.bounds.width, height: node.bounds.height)
    .foregroundStyle(palette.ink)
    .background(palette.surface, in: shape)
    .overlay(shape.strokeBorder(node.selected ? palette.accent : palette.borderStrong,
                                lineWidth: node.selected ? NessieSpace.s2 : NessieSize.borderWidth))
    .contentShape(Rectangle())
    .onTapGesture { onSelect(node.id) }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(node.selected ? [.isButton, .isSelected] : .isButton)
    .accessibilityAction { onSelect(node.id) }
    .overlay(alignment: .topLeading) { ports(node) }
  }

  @ViewBuilder private func ports(_ node: NessieWorkflowNode) -> some View {
    if node.input {
      Circle().fill(palette.inkSubtle).frame(width: NessieSize.dot, height: NessieSize.dot)
        .position(x: 0, y: NessieSize.workflowHeader / 2)
    }
    if let onConnect, node.output && !panOnly {
      ForEach(0..<max(1, node.ports.count), id: \.self) { index in
        let label = node.ports.isEmpty ? node.title : node.ports[index]
        Button { onConnect(node.id, index, nil) } label: {
          Circle().fill(palette.accent).frame(width: NessieSpace.s12, height: NessieSpace.s12)
            .frame(width: NessieSize.touchTarget,
                   height: node.ports.isEmpty ? NessieSize.touchTarget : NessieSize.workflowPort)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(labels.connect + " " + label)
        .position(x: node.bounds.width, y: node.anchor(index).y - node.position.y)
      }
    }
  }

  private func port(at point: CGPoint) -> (NessieWorkflowNode, Int)? {
    guard onConnect != nil, !panOnly else { return nil }
    for node in nodes.reversed() where node.output {
      for index in 0..<max(1, node.ports.count) {
        let anchor = viewport.screen(node.anchor(index))
        let height = node.ports.isEmpty ? NessieSize.touchTarget : NessieSize.workflowPort
        if abs(point.x - anchor.x) < NessieSize.touchTarget * viewport.zoom / 2,
           abs(point.y - anchor.y) < height * viewport.zoom / 2 { return (node, index) }
      }
    }
    return nil
  }

  private var drag: some Gesture {
    DragGesture(minimumDistance: NessieSpace.s4)
      .updating($touching) { _, active, _ in active = true }
      .onChanged { value in
        guard !pinching else { return }
        let initial = start ?? viewport
        if start == nil { start = initial }
        if let (node, index) = port(at: value.startLocation), wire != nil || initial.offset == viewport.offset {
          wire = (viewport.screen(node.anchor(index)), value.location)
        } else if !panOnly, onMove != nil,
                  var node = nodes.last(where: { $0.bounds.contains(initial.world(value.startLocation)) }) {
          node.position.x += value.translation.width / initial.zoom
          node.position.y += value.translation.height / initial.zoom
          moving = node
        } else {
          viewport.offset = CGPoint(x: initial.offset.x + value.translation.width,
                                    y: initial.offset.y + value.translation.height)
        }
      }
      .onEnded { value in
        if let moving { onMove?(moving.id, moving.position) }
        if wire != nil, let (node, index) = port(at: value.startLocation),
           let target = nodes.last(where: { $0.acceptsDrop(viewport.world(value.location)) }) {
          onConnect?(node.id, index, target.id)
        }
        clearGesture()
      }
  }

  private func magnify(_ size: CGSize) -> some Gesture {
    MagnifyGesture().updating($pinching) { _, active, _ in active = true }.onChanged { value in
      let initial = start ?? viewport
      start = initial
      moving = nil
      wire = nil
      let pivot = CGPoint(x: size.width * value.startAnchor.x, y: size.height * value.startAnchor.y)
      viewport = initial.scaled(initial.zoom * value.magnification, around: pivot)
    }.onEnded { _ in clearGesture() }
  }

  private func clearGesture() {
    start = nil
    moving = nil
    wire = nil
  }
}
