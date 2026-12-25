import UIKit

/// Draws a page that has been laid out, in the page's own units.
struct DrawnPainter {
  let pictures: [String: UIImage]
  /// Only what reaches into this part of the page is drawn.
  let visible: CGRect

  func draw(_ place: DrawnPlace, in context: CGContext) {
    guard place.extent.insetBy(dx: -40, dy: -40).intersects(visible) else { return }
    let box = place.box
    let frame = place.frame
    let faded = (box.opacity ?? 1) < 1
    if faded, (box.opacity ?? 1) <= 0 { return }
    context.saveGState()
    if faded {
      context.setAlpha(box.opacity ?? 1)
      context.beginTransparencyLayer(auxiliaryInfo: nil)
    }
    if let turn = box.turn {
      context.translateBy(x: frame.midX, y: frame.midY)
      context.rotate(by: turn * .pi / 180)
      context.translateBy(x: -frame.midX, y: -frame.midY)
    }
    let corners = Self.corners(box, frame)
    let outer = Self.path(frame, corners)
    shadows(box, frame, corners, in: context)
    ground(box, frame, outer, in: context)
    edges(place, frame, corners, outer, in: context)
    context.saveGState()
    if box.clips == true {
      let edge = place.edges
      context.addPath(Self.path(Self.inside(frame, edge), Self.inner(corners, edge)))
      context.clip()
    }
    content(place, in: context)
    for child in place.children { draw(child, in: context) }
    context.restoreGState()
    outline(box, frame, corners, in: context)
    if faded { context.endTransparencyLayer() }
    context.restoreGState()
  }

  // MARK: Content

  private func content(_ place: DrawnPlace, in context: CGContext) {
    guard place.isLeaf else { return }
    let inside = Self.inside(place.frame, place.chrome(place.frame.width))
    if place.box.runs != nil {
      let lines = place.lines ?? DrawnLines(place.box, width: inside.width)
      place.lines = lines
      lines.draw(at: inside.origin, in: context)
    } else if let vector = place.vector {
      context.saveGState()
      vector.draw(in: context, rect: inside, stretch: place.box.drawing?.stretch == true)
      context.restoreGState()
    } else if let picture = place.box.picture {
      draw(picture, inside, in: context)
    }
  }

  private func draw(_ picture: DrawnPicture, _ room: CGRect, in context: CGContext) {
    guard let image = pictures[picture.key], image.size.width > 0, image.size.height > 0 else {
      // A picture that is not here leaves its place visible.
      context.setFillColor(CGColor(gray: 0.5, alpha: 0.12))
      return context.fill(room)
    }
    var size = room.size
    if picture.fit != .fill, picture.fit != nil {
      let across = room.width / image.size.width
      let down = room.height / image.size.height
      let scale = picture.fit == .cover ? max(across, down) : min(across, down)
      size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    }
    context.saveGState()
    context.clip(to: room)
    UIGraphicsPushContext(context)
    image.draw(in: CGRect(
      x: room.midX - size.width / 2, y: room.midY - size.height / 2, width: size.width, height: size.height))
    UIGraphicsPopContext()
    context.restoreGState()
  }

  // MARK: Looks

  private func ground(_ box: DrawnBox, _ frame: CGRect, _ outer: CGPath, in context: CGContext) {
    if let fill = box.fill.flatMap(VectorColor.read), fill.alpha > 0 {
      context.addPath(outer)
      context.setFillColor(fill.cgColor)
      context.fillPath()
    }
    // The first of several is on top.
    for blend in (box.blends ?? []).reversed() {
      let colors = blend.stops.map { (VectorColor.read($0.color) ?? .clear).cgColor }
      guard colors.count > 1, let colored = CGGradient(
        colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors as CFArray,
        locations: blend.stops.map(\.offset)) else { continue }
      let line = Self.line(blend.angle, frame)
      context.saveGState()
      context.addPath(outer)
      context.clip()
      context.drawLinearGradient(
        colored, start: line.from, end: line.into, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
      context.restoreGState()
    }
  }

  /// Where a gradient of this angle starts and ends: 0 goes up, 90 to the right.
  static func line(_ angle: CGFloat, _ frame: CGRect) -> (from: CGPoint, into: CGPoint) {
    let turn = angle * .pi / 180
    let half = (abs(frame.width * sin(turn)) + abs(frame.height * cos(turn))) / 2
    let reach = CGPoint(x: sin(turn) * half, y: -cos(turn) * half)
    return (CGPoint(x: frame.midX - reach.x, y: frame.midY - reach.y),
            CGPoint(x: frame.midX + reach.x, y: frame.midY + reach.y))
  }

  /// A few outlines on top of each other fade out as a blurred edge does.
  private func shadows(_ box: DrawnBox, _ frame: CGRect, _ corners: [CGFloat], in context: CGContext) {
    guard let shadows = box.shadows else { return }
    let hole = CGMutablePath()
    hole.addRect(frame.insetBy(dx: -400, dy: -400))
    hole.addPath(Self.path(frame, corners))
    context.saveGState()
    context.addPath(hole)
    context.clip(using: .evenOdd)
    for shadow in shadows.reversed() {
      guard let color = VectorColor.read(shadow.color), color.alpha > 0 else { continue }
      let steps = shadow.blur > 0 ? 6 : 1
      for step in 0..<steps {
        let out = shadow.spread + (steps == 1 ? 0 : shadow.blur * (0.5 - CGFloat(step) / CGFloat(steps - 1)))
        let rect = frame.offsetBy(dx: shadow.x, dy: shadow.y).insetBy(dx: -out, dy: -out)
        guard rect.width > 0, rect.height > 0 else { continue }
        context.addPath(Self.path(rect, corners.map { max(0, $0 + out) }))
        context.setFillColor(color.faded(1 / Double(steps)).cgColor)
        context.fillPath()
      }
    }
    context.restoreGState()
  }

  private func outline(_ box: DrawnBox, _ frame: CGRect, _ corners: [CGFloat], in context: CGContext) {
    guard let outline = box.outline, outline.width > 0, let color = VectorColor.read(outline.color) else { return }
    let out = (outline.offset ?? 0) + outline.width / 2
    let rect = frame.insetBy(dx: -out, dy: -out)
    guard rect.width > 0, rect.height > 0 else { return }
    context.addPath(Self.path(rect, corners.map { $0 > 0 ? max(0, $0 + out) : 0 }))
    stroke(color, outline.width, outline.dashed == true, in: context)
  }

  private func stroke(_ color: VectorColor, _ width: CGFloat, _ dashed: Bool, in context: CGContext) {
    context.saveGState()
    context.setStrokeColor(color.cgColor)
    context.setLineWidth(width)
    if dashed { context.setLineDash(phase: 0, lengths: [width * 3, width * 3]) }
    context.strokePath()
    context.restoreGState()
  }

  private func edges(
    _ place: DrawnPlace, _ frame: CGRect, _ corners: [CGFloat], _ outer: CGPath, in context: CGContext
  ) {
    guard let edges = place.box.edges, edges.count == 4 else { return }
    if let first = edges[0], edges.allSatisfy({ $0 == first }), first.width > 0 {
      guard let color = VectorColor.read(first.color), color.alpha > 0 else { return }
      let half = first.width / 2
      context.addPath(Self.path(frame.insetBy(dx: half, dy: half), corners.map { max(0, $0 - half) }))
      return stroke(color, first.width, first.dashed == true, in: context)
    }
    let inside = Self.inside(frame, place.edges)
    let ring = CGMutablePath()
    ring.addPath(outer)
    ring.addPath(Self.path(inside, Self.inner(corners, place.edges)))
    let out = [frame.origin, CGPoint(x: frame.maxX, y: frame.minY), CGPoint(x: frame.maxX, y: frame.maxY),
               CGPoint(x: frame.minX, y: frame.maxY)]
    let into = [inside.origin, CGPoint(x: inside.maxX, y: inside.minY), CGPoint(x: inside.maxX, y: inside.maxY),
                CGPoint(x: inside.minX, y: inside.maxY)]
    for (side, edge) in edges.enumerated() {
      guard let edge, edge.width > 0, let color = VectorColor.read(edge.color), color.alpha > 0 else { continue }
      let next = (side + 1) % 4
      context.saveGState()
      context.addPath(ring)
      context.clip(using: .evenOdd)
      if edge.dashed == true {
        context.move(to: CGPoint(x: (out[side].x + into[side].x) / 2, y: (out[side].y + into[side].y) / 2))
        context.addLine(to: CGPoint(x: (out[next].x + into[next].x) / 2, y: (out[next].y + into[next].y) / 2))
        stroke(color, edge.width, true, in: context)
      } else {
        context.addLines(between: [out[side], out[next], into[next], into[side]])
        context.closePath()
        context.setFillColor(color.cgColor)
        context.fillPath()
      }
      context.restoreGState()
    }
  }

  // MARK: Shapes

  static func inside(_ frame: CGRect, _ insets: DrawnInsets) -> CGRect {
    CGRect(x: frame.minX + insets.left, y: frame.minY + insets.top,
           width: max(0, frame.width - insets.across), height: max(0, frame.height - insets.down))
  }

  private static func inner(_ corners: [CGFloat], _ edge: DrawnInsets) -> [CGFloat] {
    [corners[0] - max(edge.top, edge.left), corners[1] - max(edge.top, edge.right),
     corners[2] - max(edge.bottom, edge.right), corners[3] - max(edge.bottom, edge.left)].map { max(0, $0) }
  }

  /// Corners that would meet or cross are made smaller together, as in CSS.
  static func corners(_ box: DrawnBox, _ frame: CGRect) -> [CGFloat] {
    guard let corners = box.corners, corners.count == 4 else { return [0, 0, 0, 0] }
    let asked = corners.map { max(0, $0.value(of: min(frame.width, frame.height)) ?? 0) }
    let tight = [(asked[0] + asked[1], frame.width), (asked[2] + asked[3], frame.width),
                 (asked[1] + asked[2], frame.height), (asked[3] + asked[0], frame.height)]
      .reduce(CGFloat(1)) { least, side in side.0 > 0 ? min(least, side.1 / side.0) : least }
    return asked.map { $0 * max(0, tight) }
  }

  static func path(_ rect: CGRect, _ corners: [CGFloat]) -> CGPath {
    guard corners.contains(where: { $0 > 0 }) else { return CGPath(rect: rect, transform: nil) }
    let path = CGMutablePath()
    let points = [CGPoint(x: rect.minX, y: rect.minY), CGPoint(x: rect.maxX, y: rect.minY),
                  CGPoint(x: rect.maxX, y: rect.maxY), CGPoint(x: rect.minX, y: rect.maxY)]
    path.move(to: CGPoint(x: rect.minX + corners[0], y: rect.minY))
    path.addArc(tangent1End: points[1], tangent2End: points[2], radius: corners[1])
    path.addArc(tangent1End: points[2], tangent2End: points[3], radius: corners[2])
    path.addArc(tangent1End: points[3], tangent2End: points[0], radius: corners[3])
    path.addArc(tangent1End: points[0], tangent2End: points[1], radius: corners[0])
    path.closeSubpath()
    return path
  }
}
