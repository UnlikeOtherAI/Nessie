import CoreGraphics
import ImageIO
import UIKit

/// A drawing, resolved: every reference followed and every style read. Drawing it needs nothing else.
indirect enum VectorItem: Equatable, Sendable {
  case shape(VectorShape)
  case words(VectorWords)
  case picture(VectorPicture, CGRect)
  case group(VectorGroup)
}

struct VectorGroup: Equatable, Sendable {
  var transform = CGAffineTransform.identity
  var opacity: Double = 1
  var clip: VectorClip?
  var items: [VectorItem] = []
}

/// A picture inside the file. It is decoded once and downsampled via ImageIO when first drawn.
final class VectorPicture: Equatable, @unchecked Sendable {
  let data: Data
  private(set) lazy var image: UIImage? = Self.downsample(data, maxPixelSize: 1_280)

  init(_ data: Data) { self.data = data }

  private static func downsample(_ data: Data, maxPixelSize: Int) -> UIImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
          ] as CFDictionary) else { return UIImage(data: data) }
    return UIImage(cgImage: thumb)
  }

  static func == (lhs: VectorPicture, rhs: VectorPicture) -> Bool { lhs.data == rhs.data }
}

/// The shapes a group shows through, together.
struct VectorClip: Equatable, Sendable {
  struct Hole: Equatable, Sendable {
    let path: NessieVectorPath
    let transform: CGAffineTransform
    let evenOdd: Bool
  }

  var holes: [Hole] = []
  /// Measured in parts of what it clips, not in the drawing's units.
  var boxed = false
}

struct VectorShape: Equatable, Sendable {
  let path: NessieVectorPath
  var fill = VectorPaint.none
  var evenOdd = false
  var stroke = VectorPaint.none
  var line = VectorLine()
}

struct VectorLine: Equatable, Sendable {
  var width: CGFloat = 1
  var cap = "butt"
  var join = "miter"
  var miter: CGFloat = 4
  var dash: [CGFloat] = []
  var phase: CGFloat = 0
}

enum VectorPaint: Equatable, Sendable {
  case none
  case color(VectorColor)
  case gradient(VectorGradient)
}

struct VectorGradient: Equatable, Sendable {
  struct Stop: Equatable, Sendable {
    let offset: Double
    let color: VectorColor
  }

  var stops: [Stop]
  var radial: Bool
  /// From the first point to the second; for a radial one the focus and the middle.
  var from: CGPoint
  var into: CGPoint
  var radius: CGFloat = 0
  /// Measured in parts of the shape, not in the drawing's units.
  var boxed: Bool
  var transform = CGAffineTransform.identity
}

/// Words on one line. A run without a place follows the run before it.
struct VectorWords: Equatable, Sendable {
  enum Face: Equatable, Sendable { case plain, serif, mono }
  enum Anchor: Equatable, Sendable { case start, middle, end }

  struct Run: Equatable, Sendable {
    var text: String
    var across: CGFloat?
    var down: CGFloat?
    var shift = CGSize.zero
    var size: CGFloat
    var weight: Int
    var italic: Bool
    var face: Face
    var anchor: Anchor
    /// The part of the letter size by which the words hang below where they are placed.
    var drop: CGFloat
    var spacing: CGFloat
    var color: VectorColor
  }

  var runs: [Run] = []
}

extension NessieVectorPath {
  /// The box around the drawn line. A curve is walked, since its handles lie outside it.
  var bounds: CGRect { cgPath.isEmpty ? .null : cgPath.boundingBoxOfPath }

  /// Where the line starts and ends, and which way it runs there, in degrees.
  func ends() -> [(at: CGPoint, angle: CGFloat)] {
    var points: [CGPoint] = []
    var start = CGPoint.zero
    for step in steps {
      switch step {
      case .move(let end):
        points.append(end)
        start = end
      case .line(let end): points.append(end)
      case .curve(let first, let second, let end): points += [first, second, end]
      case .close: points.append(start)
      }
    }
    guard let first = points.first, let last = points.last else { return [] }
    func angle(_ from: CGPoint, _ into: CGPoint) -> CGFloat {
      atan2(into.y - from.y, into.x - from.x) * 180 / .pi
    }
    let next = points.first { $0 != first } ?? first
    let before = points.last { $0 != last } ?? last
    return [(first, angle(first, next)), (last, angle(before, last))]
  }

  static func rounded(_ rect: CGRect, across: CGFloat, down: CGFloat) -> NessieVectorPath {
    let width = min(across, rect.width / 2)
    let height = min(down, rect.height / 2)
    guard width > 0, height > 0 else {
      return polygon([
        rect.origin, CGPoint(x: rect.maxX, y: rect.minY), CGPoint(x: rect.maxX, y: rect.maxY),
        CGPoint(x: rect.minX, y: rect.maxY)
      ], closed: true)
    }
    // How far a handle stands from its point for a quarter of a circle.
    let pull: CGFloat = 0.5523
    func corner(_ from: CGPoint, _ tip: CGPoint, _ end: CGPoint) -> Step {
      .curve(
        CGPoint(x: from.x + (tip.x - from.x) * pull, y: from.y + (tip.y - from.y) * pull),
        CGPoint(x: end.x + (tip.x - end.x) * pull, y: end.y + (tip.y - end.y) * pull), end)
    }
    let left = CGPoint(x: rect.minX, y: rect.minY + height)
    let top = CGPoint(x: rect.minX + width, y: rect.minY)
    let topEnd = CGPoint(x: rect.maxX - width, y: rect.minY)
    let right = CGPoint(x: rect.maxX, y: rect.minY + height)
    let rightEnd = CGPoint(x: rect.maxX, y: rect.maxY - height)
    let bottom = CGPoint(x: rect.maxX - width, y: rect.maxY)
    let bottomEnd = CGPoint(x: rect.minX + width, y: rect.maxY)
    let leftEnd = CGPoint(x: rect.minX, y: rect.maxY - height)
    return NessieVectorPath(steps: [
      .move(top), .line(topEnd), corner(topEnd, CGPoint(x: rect.maxX, y: rect.minY), right), .line(rightEnd),
      corner(rightEnd, CGPoint(x: rect.maxX, y: rect.maxY), bottom), .line(bottomEnd),
      corner(bottomEnd, CGPoint(x: rect.minX, y: rect.maxY), leftEnd), .line(left),
      corner(left, rect.origin, top), .close
    ])
  }

  static func polygon(_ points: [CGPoint], closed: Bool) -> NessieVectorPath {
    guard let first = points.first else { return NessieVectorPath(steps: []) }
    return NessieVectorPath(steps: [.move(first)] + points.dropFirst().map { .line($0) } + (closed ? [.close] : []))
  }
}

extension VectorItem {
  /// The room the shapes take, which a gradient or clip measured in parts refers to. Lines have no width here.
  static func bounds(_ items: [VectorItem]) -> CGRect {
    items.reduce(CGRect.null) { box, item in
      switch item {
      case .shape(let shape): return box.union(shape.path.bounds)
      case .picture(_, let rect): return box.union(rect)
      case .group(let group):
        let inside = bounds(group.items)
        return inside.isNull ? box : box.union(inside.applying(group.transform))
      case .words: return box
      }
    }
  }
}
