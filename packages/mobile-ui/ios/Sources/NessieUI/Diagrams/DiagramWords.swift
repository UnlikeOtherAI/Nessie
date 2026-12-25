import SwiftUI
import UIKit

/// The sizes of a diagram's words at the reader's own text size, and of the shape around them.
struct DiagramWords {
  static let widest = NessieSize.workflowWidth - 2 * NessieSpace.s16
  static let lines: CGFloat = 6

  let title: UIFont
  let caption: UIFont

  init(_ size: DynamicTypeSize) {
    let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
    title = Self.font(.subheadline, .semibold, traits)
    caption = Self.font(.caption1, .regular, traits)
  }

  private static func font(
    _ style: UIFont.TextStyle, _ weight: UIFont.Weight, _ traits: UITraitCollection
  ) -> UIFont {
    let points = UIFont.preferredFont(forTextStyle: style, compatibleWith: traits).pointSize
    return UIFont.systemFont(ofSize: points, weight: weight)
  }

  func size(_ text: String, _ font: UIFont) -> CGSize {
    guard !text.isEmpty else { return .zero }
    let rect = (text as NSString).boundingRect(
      with: CGSize(width: Self.widest, height: ceil(font.lineHeight * Self.lines)),
      options: [.usesLineFragmentOrigin, .usesFontLeading], attributes: [.font: font], context: nil)
    return CGSize(width: min(Self.widest, ceil(rect.width) + 1),
                  height: min(ceil(rect.height), ceil(font.lineHeight * Self.lines)))
  }

  func sizes(_ diagram: NessieDiagram) -> DiagramLayout.Sizes {
    var sizes = DiagramLayout.Sizes(nodes: [:], labels: [:], groups: [:])
    for node in diagram.nodes { sizes.nodes[node.id] = node.shape.size(around: words(node)) }
    for (index, link) in diagram.links.enumerated() where !link.label.isEmpty && link.line != .hidden {
      let words = size(link.label, caption)
      sizes.labels[index] = CGSize(width: words.width + NessieSpace.s8, height: words.height + NessieSpace.s4)
    }
    for group in diagram.groups where !group.title.isEmpty {
      let words = size(group.title, caption)
      sizes.groups[group.id] = CGSize(width: words.width, height: words.height)
    }
    return sizes
  }

  /// The block of a node's two texts, one under the other.
  func words(_ node: NessieDiagram.Node) -> CGSize {
    let name = size(node.title, title), more = size(node.caption, caption)
    let gap = more.height > 0 ? NessieSpace.s2 : 0
    return CGSize(width: max(name.width, more.width), height: name.height + gap + more.height)
  }
}

extension NessieDiagram.Shape {
  /// How large the shape is so that a block of words fits inside its outline.
  func size(around words: CGSize) -> CGSize {
    let wide = words.width + 2 * NessieSpace.s12
    let high = words.height + 2 * NessieSpace.s8
    var size: CGSize
    switch self {
    case .rectangle, .rounded: size = CGSize(width: wide, height: high)
    case .stadium: size = CGSize(width: wide + high / 2, height: high)
    case .subroutine: size = CGSize(width: wide + 2 * NessieSpace.s8, height: high)
    case .cylinder: size = CGSize(width: wide, height: high + 2 * NessieSpace.s12)
    case .circle, .doubleCircle:
      let side = hypot(words.width, words.height) + (self == .circle ? NessieSpace.s16 : NessieSpace.s24)
      size = CGSize(width: side, height: side)
    case .flag: size = CGSize(width: wide + NessieSpace.s16, height: high)
    case .diamond:
      size = CGSize(width: words.width / 0.6 + NessieSpace.s16, height: words.height / 0.4 + NessieSpace.s8)
    case .hexagon, .leanRight, .leanLeft, .trapezoid, .trapezoidFlipped:
      size = CGSize(width: wide + high, height: high)
    }
    size.width = max(size.width, NessieSize.touchTarget + NessieSpace.s20)
    size.height = max(size.height, NessieSize.touchTarget)
    if self == .circle || self == .doubleCircle {
      size = CGSize(width: max(size.width, size.height), height: max(size.width, size.height))
    }
    return size
  }

  /// The outline inside a rectangle; the second path holds the lines drawn over the fill.
  func outline(in rect: CGRect) -> (edge: Path, marks: Path) {
    if let corners = corners(rect.size) {
      let edge = Path { path in
        path.addLines(corners.map { CGPoint(x: rect.minX + $0.x, y: rect.minY + $0.y) })
        path.closeSubpath()
      }
      return (edge, Path())
    }
    switch self {
    case .rounded: return (Path(roundedRect: rect, cornerRadius: NessieRadius.md), Path())
    case .stadium: return (Path(roundedRect: rect, cornerRadius: rect.height / 2), Path())
    case .subroutine: return (Path(rect), Self.rails(rect))
    case .cylinder: return Self.cylinder(rect)
    case .circle: return (Path(ellipseIn: rect), Path())
    case .doubleCircle:
      return (Path(ellipseIn: rect), Path(ellipseIn: rect.insetBy(dx: NessieSpace.s4, dy: NessieSpace.s4)))
    default: return (Path(rect), Path())
    }
  }

  /// The corners of a shape with straight, slanted sides; nil for every other shape.
  private func corners(_ size: CGSize) -> [CGPoint]? {
    let wide = size.width, high = size.height
    let slant = min(high / 2, wide / 4)
    func points(_ pairs: [(CGFloat, CGFloat)]) -> [CGPoint] { pairs.map { CGPoint(x: $0.0, y: $0.1) } }
    switch self {
    case .flag: return points([(0, 0), (wide, 0), (wide, high), (0, high), (NessieSpace.s16, high / 2)])
    case .diamond: return points([(wide / 2, 0), (wide, high / 2), (wide / 2, high), (0, high / 2)])
    case .hexagon:
      return points([(slant, 0), (wide - slant, 0), (wide, high / 2), (wide - slant, high), (slant, high),
                     (0, high / 2)])
    case .leanRight: return points([(slant, 0), (wide, 0), (wide - slant, high), (0, high)])
    case .leanLeft: return points([(0, 0), (wide - slant, 0), (wide, high), (slant, high)])
    case .trapezoid: return points([(slant, 0), (wide - slant, 0), (wide, high), (0, high)])
    case .trapezoidFlipped: return points([(0, 0), (wide, 0), (wide - slant, high), (slant, high)])
    default: return nil
    }
  }

  private static func rails(_ rect: CGRect) -> Path {
    var marks = Path()
    for edge in [rect.minX + NessieSpace.s8, rect.maxX - NessieSpace.s8] {
      marks.move(to: CGPoint(x: edge, y: rect.minY))
      marks.addLine(to: CGPoint(x: edge, y: rect.maxY))
    }
    return marks
  }

  private static func cylinder(_ rect: CGRect) -> (edge: Path, marks: Path) {
    let lid = NessieSpace.s12
    let top = CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: lid)
    var edge = Path()
    edge.move(to: CGPoint(x: rect.minX, y: top.midY))
    edge.addQuadCurve(to: CGPoint(x: rect.maxX, y: top.midY),
                      control: CGPoint(x: rect.midX, y: rect.minY - lid / 2))
    edge.addLine(to: CGPoint(x: rect.maxX, y: rect.maxY - lid / 2))
    edge.addQuadCurve(to: CGPoint(x: rect.minX, y: rect.maxY - lid / 2),
                      control: CGPoint(x: rect.midX, y: rect.maxY + lid / 2))
    edge.closeSubpath()
    var marks = Path()
    marks.move(to: CGPoint(x: rect.minX, y: top.midY))
    marks.addQuadCurve(to: CGPoint(x: rect.maxX, y: top.midY), control: CGPoint(x: rect.midX, y: rect.minY + lid * 1.5))
    return (edge, marks)
  }
}
