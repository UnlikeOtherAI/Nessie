import SwiftUI
import UIKit

/// Draws the items of a drawing in its own units, wherever the context stands.
struct VectorRenderer {
  func draw(_ items: [VectorItem], in context: CGContext) {
    for item in items {
      switch item {
      case .shape(let shape): draw(shape, in: context)
      case .words(let words): draw(words, in: context)
      case .picture(let picture, let rect): draw(picture, rect, in: context)
      case .group(let group): draw(group, in: context)
      }
    }
  }

  private func draw(_ group: VectorGroup, in context: CGContext) {
    context.saveGState()
    context.concatenate(group.transform)
    if let clip = group.clip { cut(clip, around: group.items, in: context) }
    if group.opacity < 1 {
      context.setAlpha(group.opacity)
      context.beginTransparencyLayer(auxiliaryInfo: nil)
      draw(group.items, in: context)
      context.endTransparencyLayer()
    } else {
      draw(group.items, in: context)
    }
    context.restoreGState()
  }

  private func cut(_ clip: VectorClip, around items: [VectorItem], in context: CGContext) {
    var place = CGAffineTransform.identity
    if clip.boxed { place = Self.boxed(VectorItem.bounds(items)) }
    let whole = CGMutablePath()
    for hole in clip.holes { whole.addPath(hole.path.cgPath, transform: hole.transform.concatenating(place)) }
    guard !whole.isEmpty else { return context.clip(to: .zero) }
    context.addPath(whole)
    context.clip(using: clip.holes.allSatisfy(\.evenOdd) ? .evenOdd : .winding)
  }

  private static func boxed(_ rect: CGRect) -> CGAffineTransform {
    guard !rect.isNull else { return .identity }
    return CGAffineTransform(translationX: rect.minX, y: rect.minY).scaledBy(x: rect.width, y: rect.height)
  }

  // MARK: Shapes

  private func draw(_ shape: VectorShape, in context: CGContext) {
    guard !shape.path.cgPath.isEmpty else { return }
    let rule: CGPathFillRule = shape.evenOdd ? .evenOdd : .winding
    switch shape.fill {
    case .none: break
    case .color(let color):
      context.addPath(shape.path.cgPath)
      context.setFillColor(color.cgColor)
      context.fillPath(using: rule)
    case .gradient(let gradient):
      context.saveGState()
      context.addPath(shape.path.cgPath)
      context.clip(using: rule)
      paint(gradient, shape.path.bounds, in: context)
      context.restoreGState()
    }
    guard shape.stroke != .none else { return }
    context.saveGState()
    set(shape.line, in: context)
    context.addPath(shape.path.cgPath)
    if case .color(let color) = shape.stroke {
      context.setStrokeColor(color.cgColor)
      context.strokePath()
    } else if case .gradient(let gradient) = shape.stroke {
      context.replacePathWithStrokedPath()
      context.clip()
      paint(gradient, shape.path.bounds, in: context)
    }
    context.restoreGState()
  }

  private func set(_ line: VectorLine, in context: CGContext) {
    context.setLineWidth(line.width)
    context.setLineCap(line.cap == "round" ? .round : line.cap == "square" ? .square : .butt)
    context.setLineJoin(line.join == "round" ? .round : line.join == "bevel" ? .bevel : .miter)
    context.setMiterLimit(line.miter)
    if !line.dash.isEmpty { context.setLineDash(phase: line.phase, lengths: line.dash) }
  }

  private func paint(_ gradient: VectorGradient, _ box: CGRect, in context: CGContext) {
    let colors = gradient.stops.map(\.color.cgColor) as CFArray
    let places = gradient.stops.map { CGFloat($0.offset) }
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
      let colored = CGGradient(colorsSpace: space, colors: colors, locations: places) else { return }
    // A flat line has no box to measure in, so it stays unpainted, as in a browser.
    if gradient.boxed {
      guard box.width > 0, box.height > 0 else { return }
      context.concatenate(Self.boxed(box))
    }
    context.concatenate(gradient.transform)
    let beyond: CGGradientDrawingOptions = [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    if gradient.radial {
      context.drawRadialGradient(
        colored, startCenter: gradient.from, startRadius: 0, endCenter: gradient.into, endRadius: gradient.radius,
        options: beyond)
    } else {
      context.drawLinearGradient(colored, start: gradient.from, end: gradient.into, options: beyond)
    }
  }

  private func draw(_ picture: VectorPicture, _ rect: CGRect, in context: CGContext) {
    guard let image = picture.image, image.size.width > 0, image.size.height > 0 else { return }
    let scale = min(rect.width / image.size.width, rect.height / image.size.height)
    let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
    UIGraphicsPushContext(context)
    image.draw(in: CGRect(
      x: rect.midX - size.width / 2, y: rect.midY - size.height / 2, width: size.width, height: size.height))
    UIGraphicsPopContext()
  }

  // MARK: Words

  private func draw(_ words: VectorWords, in context: CGContext) {
    let pieces = words.runs.map { NSAttributedString(string: $0.text, attributes: Self.attributes($0)) }
    let widths = pieces.map { $0.size().width }
    var pen = CGPoint.zero
    UIGraphicsPushContext(context)
    for (index, run) in words.runs.enumerated() {
      if let across = run.across {
        // The whole line up to the next one that has a place of its own is set around this one.
        let next = words.runs[(index + 1)...].firstIndex { $0.across != nil } ?? words.runs.count
        let width = widths[index..<next].reduce(0, +)
        pen.x = across - (run.anchor == .middle ? width / 2 : run.anchor == .end ? width : 0)
      }
      if let down = run.down { pen.y = down }
      pen.x += run.shift.width
      pen.y += run.shift.height
      let font = Self.font(run)
      pieces[index].draw(at: CGPoint(x: pen.x, y: pen.y + run.drop * run.size - font.ascender))
      pen.x += widths[index]
    }
    UIGraphicsPopContext()
  }

  private static func attributes(_ run: VectorWords.Run) -> [NSAttributedString.Key: Any] {
    [.font: font(run), .foregroundColor: UIColor(cgColor: run.color.cgColor), .kern: run.spacing]
  }

  private static func font(_ run: VectorWords.Run) -> UIFont {
    let weight: UIFont.Weight
    switch run.weight {
    case ..<350: weight = .light
    case ..<450: weight = .regular
    case ..<550: weight = .medium
    case ..<650: weight = .semibold
    case ..<800: weight = .bold
    default: weight = .heavy
    }
    let size = max(0.1, run.size)
    let plain = run.face == .mono
      ? UIFont.monospacedSystemFont(ofSize: size, weight: weight) : UIFont.systemFont(ofSize: size, weight: weight)
    var look = plain.fontDescriptor
    if run.face == .serif { look = look.withDesign(.serif) ?? look }
    if run.italic { look = look.withSymbolicTraits(look.symbolicTraits.union(.traitItalic)) ?? look }
    return UIFont(descriptor: look, size: size)
  }
}
