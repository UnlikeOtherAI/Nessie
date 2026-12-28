import SwiftUI

/// One layer of a mark: a path that is filled, stroked, or both. `ink` takes the colour the caller gives.
struct NessieMarkLayer: Sendable {
  let path: String
  let fill: String?
  let stroke: String?
  let width: CGFloat
  let opacity: Double

  init(_ path: String, fill: String? = nil, stroke: String? = nil, width: CGFloat = 0, opacity: Double = 1) {
    self.path = path
    self.fill = fill
    self.stroke = stroke
    self.width = width
    self.opacity = opacity
  }
}

/// A service's, network's or maker's own mark, drawn from path data the library holds. With `tint` the whole
/// mark takes that colour; without it each part keeps its own, and the parts that have none are muted ink.
/// Give it a `label` where no name is printed beside it.
public struct NessieBrandMark: View {
  @Environment(\.nessiePalette) private var palette
  @ScaledMetric(relativeTo: .body) private var scale: CGFloat = 1
  private let name: NessieMarkName
  private let size: CGFloat
  private let follows: Bool
  private let tint: Color?
  private let label: String?

  public init(_ name: NessieMarkName, size: NessieIconSize = .md, tint: Color? = nil, label: String? = nil) {
    self.name = name
    self.size = size.points
    follows = true
    self.tint = tint
    self.label = label
  }

  /// A mark drawn exactly `points` wide, for a screen that scales its own measurements.
  public init(_ name: NessieMarkName, points: CGFloat, tint: Color? = nil, label: String? = nil) {
    self.name = name
    size = points
    follows = false
    self.tint = tint
    self.label = label
  }

  public var body: some View {
    let side = follows ? size * min(scale, 1.4) : size
    Canvas { context, canvas in draw(&context, in: canvas) }
      .frame(width: side, height: side)
      .accessibilityElement()
      .accessibilityLabel(label ?? "")
      .accessibilityAddTraits(.isImage)
      .accessibilityHidden(label == nil)
  }

  private func draw(_ context: inout GraphicsContext, in canvas: CGSize) {
    let box = name.box
    let fit = min(canvas.width / box.width, canvas.height / box.height)
    var transform = CGAffineTransform(translationX: canvas.width / 2, y: canvas.height / 2)
      .scaledBy(x: fit, y: fit)
      .translatedBy(x: -box.midX, y: -box.midY)
    for layer in name.layers {
      let read = NessieVectorPath(layer.path)
      guard read.isComplete, let placed = read.cgPath.copy(using: &transform) else { continue }
      let path = Path(placed)
      if let fill = layer.fill {
        context.fill(path, with: .color(colour(fill).opacity(layer.opacity)))
      }
      if let stroke = layer.stroke {
        context.stroke(
          path, with: .color(colour(stroke).opacity(layer.opacity)),
          style: StrokeStyle(lineWidth: layer.width * fit, lineCap: .round, lineJoin: .round))
      }
    }
  }

  private func colour(_ paint: String) -> Color { tint ?? NessieColor.css(paint) ?? palette.inkMuted }
}
