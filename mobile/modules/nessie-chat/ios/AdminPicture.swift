import NessieUI
import SwiftUI
import UIKit

extension AdminDrawing {
  /// Nil when one of its images can't be read. The screen does without the picture then.
  @MainActor func painted() async -> UIImage? {
    guard (1...512).contains(size), layers.count <= 16 else { return nil }
    var images: [String: UIImage] = [:]
    for source in Set(layers.compactMap(\.image)) {
      guard let image = await ChatAvatarImages.image(source), image.size.width > 0, image.size.height > 0 else {
        return nil
      }
      images[source] = image
    }
    let format = UIGraphicsImageRendererFormat()
    format.scale = 3
    return UIGraphicsImageRenderer(size: CGSize(width: size, height: size), format: format).image { context in
      for layer in layers {
        let box = CGRect(x: layer.x, y: layer.y, width: layer.width, height: layer.height)
        if let fill = layer.fill {
          UIColor(ChatPalette.css(fill, default: .clear)).setFill()
          context.fill(box)
        } else if let image = layer.image.flatMap({ images[$0] }) {
          let scale = min(box.width / image.size.width, box.height / image.size.height)
          let fitted = CGSize(width: image.size.width * scale, height: image.size.height * scale)
          image.draw(in: CGRect(origin: CGPoint(
            x: box.midX - fitted.width / 2, y: box.midY - fitted.height / 2), size: fitted))
        }
      }
    }
  }
}

extension AdminCrop {
  /// Large enough to stay sharp at three times the finished size, and no larger.
  private static let decodedEdge = 3_072
  private static let side = 512.0
  private static let corner = 143.0

  static func photo(_ data: Data) -> UIImage? {
    guard let photo = ChatAvatarImages.downsample(data, maxPixelSize: decodedEdge),
          photo.size.width > 0, photo.size.height > 0 else { return nil }
    return photo
  }

  /// The finished square, the same as the web editor saves: 512 pixels, round corners on clear.
  func applied(to photo: UIImage) -> UIImage {
    let scale = Self.side * min(max(zoom, 1), 3) / min(photo.size.width, photo.size.height)
    let drawn = CGSize(width: photo.size.width * scale, height: photo.size.height * scale)
    let origin = CGPoint(
      x: (Self.side - drawn.width) * min(max(x, 0), 1), y: (Self.side - drawn.height) * min(max(y, 0), 1))
    let square = CGRect(x: 0, y: 0, width: Self.side, height: Self.side)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = false
    return UIGraphicsImageRenderer(size: square.size, format: format).image { context in
      context.cgContext.interpolationQuality = .high
      context.cgContext.addPath(CGPath(
        roundedRect: square, cornerWidth: Self.corner, cornerHeight: Self.corner, transform: nil))
      context.cgContext.clip()
      photo.draw(in: CGRect(origin: origin, size: drawn))
    }
  }
}

/// A picture on its own, in place of the finished bytes an older page sends.
struct AdminDrawingPreview: View {
  let drawing: AdminDrawing
  let label: String
  @State private var picture: Image?

  var body: some View {
    // The stack is there before the picture is, so the task has a view to belong to.
    ZStack {
      if let picture { NessieAvatar(name: label, image: picture, size: .xxl, shape: .tile) }
    }
    .task(id: drawing) { picture = await drawing.painted().map(Image.init(uiImage:)) }
  }
}
