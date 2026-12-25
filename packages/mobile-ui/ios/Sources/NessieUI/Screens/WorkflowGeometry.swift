import SwiftUI

/// World coordinates are independent of the viewport. A named port occupies its own row under the title.
public struct NessieWorkflowNode: Identifiable {
  public let id: String
  public var position: CGPoint
  let title: String
  let detail: String
  let icon: NessieIconName
  let tone: NessieTone
  let ports: [String]
  let input: Bool
  let output: Bool
  let selected: Bool

  public init(
    id: String, position: CGPoint, title: String, detail: String = "", icon: NessieIconName = .play,
    tone: NessieTone = .accent, ports: [String] = [], input: Bool = true, output: Bool = true, selected: Bool = false
  ) {
    self.id = id
    self.position = position
    self.title = title
    self.detail = detail
    self.icon = icon
    self.tone = tone
    self.ports = ports
    self.input = input
    self.output = output
    self.selected = selected
  }

  var bounds: CGRect {
    CGRect(origin: position, size: CGSize(
      width: NessieSize.workflowWidth,
      height: NessieSize.workflowHeader + CGFloat(ports.count) * NessieSize.workflowPort
    ))
  }

  func acceptsDrop(_ point: CGPoint) -> Bool {
    let inlet = anchor(nil)
    return input && (bounds.contains(point)
      || hypot(point.x - inlet.x, point.y - inlet.y) <= NessieSize.touchTarget / 2)
  }

  func anchor(_ port: Int?) -> CGPoint {
    let offset = port != nil && !ports.isEmpty
      ? NessieSize.workflowHeader + (CGFloat(port ?? 0) + 0.5) * NessieSize.workflowPort
      : NessieSize.workflowHeader / 2
    return CGPoint(x: port == nil ? bounds.minX : bounds.maxX, y: position.y + offset)
  }
}

public struct NessieWorkflowLink: Identifiable {
  public let id: String
  let source: String
  let target: String
  let port: Int
  let label: String
  let selected: Bool

  public init(id: String, source: String, target: String, port: Int = 0, label: String, selected: Bool = false) {
    self.id = id
    self.source = source
    self.target = target
    self.port = port
    self.label = label
    self.selected = selected
  }
}

public struct NessieWorkflowLabels {
  let zoomOut: String
  let zoomIn: String
  let reset: String
  let fit: String
  let connect: String

  public init(zoomOut: String, zoomIn: String, reset: String, fit: String, connect: String) {
    self.zoomOut = zoomOut
    self.zoomIn = zoomIn
    self.reset = reset
    self.fit = fit
    self.connect = connect
  }
}

struct WorkflowViewport {
  var zoom: CGFloat = 1
  var offset: CGPoint = .zero

  func screen(_ point: CGPoint) -> CGPoint {
    CGPoint(x: point.x * zoom + offset.x, y: point.y * zoom + offset.y)
  }

  func world(_ point: CGPoint) -> CGPoint {
    CGPoint(x: (point.x - offset.x) / zoom, y: (point.y - offset.y) / zoom)
  }

  func scaled(_ value: CGFloat, around pivot: CGPoint, floor: CGFloat = 0.2, ceiling: CGFloat = 2) -> Self {
    let factor = min(ceiling, max(floor, value))
    let focus = world(pivot)
    return Self(zoom: factor, offset: CGPoint(x: pivot.x - focus.x * factor, y: pivot.y - focus.y * factor))
  }

  static func fit(_ nodes: [NessieWorkflowNode], size: CGSize) -> Self {
    let rect = nodes.reduce(CGRect.null) { $0.union($1.bounds) }
    return fit(rect, size: size, padding: NessieSize.workflowPadding)
  }

  /// The whole of `rect` in view and centred, never larger than life.
  static func fit(_ rect: CGRect, size: CGSize, padding: CGFloat, floor: CGFloat = 0.2) -> Self {
    guard !rect.isNull, size.width > 0, size.height > 0 else { return Self() }
    let width = (size.width - 2 * padding) / max(1, rect.width)
    let factor = max(floor, min(1, width, (size.height - 2 * padding) / max(1, rect.height)))
    return Self(zoom: factor, offset: CGPoint(
      x: size.width / 2 - rect.midX * factor, y: size.height / 2 - rect.midY * factor
    ))
  }
}

struct WorkflowWire: Identifiable {
  let link: NessieWorkflowLink
  let start: CGPoint
  let end: CGPoint
  var id: String { link.id }
  var middle: CGPoint { CGPoint(x: (start.x + end.x) / 2, y: (start.y + end.y) / 2) }

  func path() -> Path {
    let bend = max(NessieSpace.s24, abs(end.x - start.x) / 2)
    var path = Path()
    path.move(to: start)
    path.addCurve(to: end, control1: CGPoint(x: start.x + bend, y: start.y),
                  control2: CGPoint(x: end.x - bend, y: end.y))
    return path
  }
}
