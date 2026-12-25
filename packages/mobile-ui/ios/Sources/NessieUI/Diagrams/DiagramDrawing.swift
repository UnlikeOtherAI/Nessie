import SwiftUI
import UIKit

/// Draws a placed diagram at any zoom, letters included, so nothing blurs.
struct DiagramDrawing {
  let diagram: NessieDiagram
  let layout: DiagramLayout
  let words: DiagramWords
  let palette: NessiePalette
  let paper: Color

  func draw(_ context: inout GraphicsContext, viewport: WorkflowViewport) {
    context.translateBy(x: viewport.offset.x, y: viewport.offset.y)
    context.scaleBy(x: viewport.zoom, y: viewport.zoom)
    let titles = Dictionary(diagram.groups.map { ($0.id, $0.title) }, uniquingKeysWith: { first, _ in first })
    for group in layout.groups { frame(context, group.rect, title: titles[group.id] ?? "") }
    for route in layout.routes { arrow(context, route) }
    for node in diagram.nodes {
      if let rect = layout.nodes[node.id] { box(context, node, rect) }
    }
    for route in layout.routes { label(context, route) }
  }

  private func frame(_ context: GraphicsContext, _ rect: CGRect, title: String) {
    let path = Path(roundedRect: rect, cornerRadius: NessieRadius.lg)
    context.fill(path, with: .color(palette.surfaceRaised))
    context.stroke(path, with: .color(palette.border), lineWidth: NessieSize.borderWidth)
    guard !title.isEmpty else { return }
    let size = words.size(title, words.caption)
    write(context, title, words.caption, palette.inkMuted,
          in: CGRect(origin: CGPoint(x: rect.midX - size.width / 2, y: rect.minY + NessieSpace.s8), size: size))
  }

  private func box(_ context: GraphicsContext, _ node: NessieDiagram.Node, _ rect: CGRect) {
    let outline = node.shape.outline(in: rect)
    let color = node.tone.map { $0.fill(palette) } ?? palette.borderStrong
    let style = StrokeStyle(lineWidth: NessieSize.borderWidth * 1.5,
                            dash: node.dashed ? [NessieSpace.s6, NessieSpace.s4] : [])
    context.fill(outline.edge, with: .color(node.tone.map { $0.soft(palette) } ?? palette.surface))
    context.stroke(outline.edge, with: .color(color), style: style)
    context.stroke(outline.marks, with: .color(color), style: style)
    let block = words.words(node)
    var top = rect.midY - block.height / 2
    if node.shape == .cylinder { top += NessieSpace.s6 }
    let middle = node.shape == .flag ? rect.midX + NessieSpace.s8 : rect.midX
    let title = words.size(node.title, words.title)
    write(context, node.title, words.title, node.opens ? palette.link : palette.ink,
          in: CGRect(x: middle - title.width / 2, y: top, width: title.width, height: title.height))
    guard !node.caption.isEmpty else { return }
    let caption = words.size(node.caption, words.caption)
    write(context, node.caption, words.caption, palette.inkMuted,
          in: CGRect(x: middle - caption.width / 2, y: top + title.height + NessieSpace.s2,
                     width: caption.width, height: caption.height))
  }

  /// The same text engine that measured the words draws them, so they always fit.
  private func write(_ context: GraphicsContext, _ text: String, _ font: UIFont, _ color: Color, in rect: CGRect) {
    let style = NSMutableParagraphStyle()
    style.alignment = .center
    let words = NSAttributedString(string: text, attributes: [
      .font: font, .foregroundColor: UIColor(color), .paragraphStyle: style
    ])
    context.withCGContext { drawing in
      UIGraphicsPushContext(drawing)
      words.draw(with: rect, options: [.usesLineFragmentOrigin, .usesFontLeading, .truncatesLastVisibleLine],
                 context: nil)
      UIGraphicsPopContext()
    }
  }

  private func arrow(_ context: GraphicsContext, _ route: DiagramLayout.Route) {
    let link = diagram.links[route.link]
    guard link.line != .hidden, let start = route.points.first, route.points.count > 3 else { return }
    var path = Path()
    path.move(to: start)
    for index in stride(from: 1, to: route.points.count - 2, by: 3) {
      path.addCurve(to: route.points[index + 2], control1: route.points[index], control2: route.points[index + 1])
    }
    context.stroke(path, with: .color(palette.inkMuted), style: StrokeStyle(
      lineWidth: link.line == .thick ? NessieSize.focusRing : NessieSize.borderWidth * 1.5,
      dash: link.line == .dotted ? [NessieSpace.s4, NessieSpace.s4] : []))
    let last = route.points.count - 1
    tip(context, link.head, at: route.points[last], from: route.points[last - 1])
    tip(context, link.tail, at: start, from: route.points[1])
  }

  private func tip(_ context: GraphicsContext, _ tip: NessieDiagram.Tip, at end: CGPoint, from: CGPoint) {
    let length = hypot(end.x - from.x, end.y - from.y)
    guard tip != .none, length > 0 else { return }
    let along = CGPoint(x: (end.x - from.x) / length, y: (end.y - from.y) / length)
    let size = NessieSpace.s8
    func point(_ back: CGFloat, _ beside: CGFloat) -> CGPoint {
      CGPoint(x: end.x - along.x * back - along.y * beside, y: end.y - along.y * back + along.x * beside)
    }
    var path = Path()
    switch tip {
    case .none: return
    case .arrow:
      path.addLines([end, point(size, size / 2), point(size, -size / 2)])
      path.closeSubpath()
      context.fill(path, with: .color(palette.inkMuted))
    case .circle:
      let middle = point(size / 2, 0)
      path.addEllipse(in: CGRect(x: middle.x - size / 2, y: middle.y - size / 2, width: size, height: size))
      context.fill(path, with: .color(palette.inkMuted))
    case .cross:
      path.move(to: point(0, size / 2))
      path.addLine(to: point(size, -size / 2))
      path.move(to: point(0, -size / 2))
      path.addLine(to: point(size, size / 2))
      context.stroke(path, with: .color(palette.inkMuted), lineWidth: NessieSize.borderWidth * 1.5)
    }
  }

  private func label(_ context: GraphicsContext, _ route: DiagramLayout.Route) {
    guard let rect = route.label, diagram.links[route.link].line != .hidden else { return }
    context.fill(Path(roundedRect: rect, cornerRadius: NessieRadius.xs), with: .color(paper))
    write(context, diagram.links[route.link].label, words.caption, palette.inkMuted,
          in: rect.insetBy(dx: NessieSpace.s4, dy: NessieSpace.s2))
  }
}
