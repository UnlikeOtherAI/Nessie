import SwiftUI
import UIKit

/// The background of a widget, painted once at the size it stands in. The extension has 30 MB of memory, so it hands
/// the system one picture instead of the shapes.
struct HomeWidgetBackdrop: View {
  @Environment(\.colorScheme) private var scheme
  @Environment(\.displayScale) private var scale
  let design: HomeWidgetDesign
  let picture: URL?

  var body: some View {
    GeometryReader { room in
      if let image = Self.image(design, picture: picture, size: room.size, scale: scale, scheme: scheme) {
        Image(uiImage: image).resizable()
      }
    }
    .accessibilityHidden(true)
  }

  private static let painted: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 24
    return cache
  }()

  private static func image(
    _ design: HomeWidgetDesign, picture: URL?, size: CGSize, scale: CGFloat, scheme: ColorScheme
  ) -> UIImage? {
    guard size.width >= 1, size.height >= 1 else { return nil }
    let place = "\(Int(size.width))x\(Int(size.height))@\(scale) \(scheme)"
    let key = "\(design.document.hashValue) \(picture?.lastPathComponent ?? "") \(place)" as NSString
    if let kept = painted.object(forKey: key) { return kept }
    let format = UIGraphicsImageRendererFormat()
    format.scale = scale
    format.opaque = true
    let image = UIGraphicsImageRenderer(size: size, format: format).image { paper in
      let brush = HomeWidgetBrush(context: paper.cgContext, size: size, scheme: scheme)
      brush.paint(design.background, picture: picture, pixels: max(size.width, size.height) * scale)
    }
    painted.setObject(image, forKey: key)
    return image
  }
}

private struct HomeWidgetBrush {
  let context: CGContext
  let size: CGSize
  let scheme: ColorScheme

  private var room: CGRect { CGRect(origin: .zero, size: size) }

  func paint(_ background: HomeWidgetBackground, picture: URL?, pixels: CGFloat) {
    if let gradient = background.gradient {
      shade(from: background.color, to: gradient.to, angle: gradient.angle)
    } else {
      context.setFillColor(background.color.channels(scheme).cgColor)
      context.fill(room)
    }
    for layer in background.layers {
      switch layer {
      case .drawing(let drawing, let opacity):
        faded(opacity) { drawing.draw(in: context, rect: room) }
      case .picture(let focus, let opacity):
        guard let picture, let image = Self.read(picture, pixels: pixels) else { continue }
        faded(opacity) { cover(with: image, around: focus) }
      case .shade(let from, let to, let angle):
        shade(from: from, to: to, angle: angle)
      }
    }
  }

  private func faded(_ opacity: Double, _ draw: () -> Void) {
    context.saveGState()
    context.setAlpha(opacity)
    context.beginTransparencyLayer(auxiliaryInfo: nil)
    draw()
    context.endTransparencyLayer()
    context.restoreGState()
  }

  /// 0 goes right, 90 goes down. The colours reach the corners at every angle.
  private func shade(from: HomeWidgetColor, to: HomeWidgetColor, angle: Double) {
    let colors = [from.channels(scheme).cgColor, to.channels(scheme).cgColor] as CFArray
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
      let gradient = CGGradient(colorsSpace: space, colors: colors, locations: [0, 1]) else { return }
    let turn = angle * .pi / 180
    let way = CGVector(dx: cos(turn), dy: sin(turn))
    let half = (abs(size.width * way.dx) + abs(size.height * way.dy)) / 2
    let middle = CGPoint(x: room.midX, y: room.midY)
    context.drawLinearGradient(
      gradient, start: CGPoint(x: middle.x - way.dx * half, y: middle.y - way.dy * half),
      end: CGPoint(x: middle.x + way.dx * half, y: middle.y + way.dy * half),
      options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
  }

  private func cover(with image: CGImage, around focus: UnitPoint) {
    let zoom = max(size.width / CGFloat(image.width), size.height / CGFloat(image.height))
    let whole = CGSize(width: CGFloat(image.width) * zoom, height: CGFloat(image.height) * zoom)
    func offset(_ room: CGFloat, _ length: CGFloat, _ point: CGFloat) -> CGFloat {
      min(0, max(room - length, room / 2 - length * point))
    }
    let place = CGRect(
      origin: CGPoint(
        x: offset(size.width, whole.width, focus.x), y: offset(size.height, whole.height, focus.y)),
      size: whole)
    UIImage(cgImage: image).draw(in: place)
  }

  /// Decoded no larger than it is drawn. The painted picture is 3:2, so its height decides in a square widget.
  private static func read(_ url: URL, pixels: CGFloat) -> CGImage? {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateThumbnailAtIndex(source, 0, [
      kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: min(1536, pixels * 1.5),
    ] as CFDictionary)
  }
}
