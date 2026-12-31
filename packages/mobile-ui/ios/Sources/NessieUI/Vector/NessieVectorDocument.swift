import CoreGraphics
import Foundation

/// A drawing read from an SVG file: shapes, paths, groups, gradients, words, cuts and references. Nothing in it runs
/// and nothing it names is fetched. Read a large file away from the main thread.
public struct NessieVectorDocument: Equatable, Sendable {
  /// The size the file asks for.
  public let size: CGSize
  /// The name the file gives itself, or nothing.
  public let title: String
  /// False when the file holds something this reader leaves out: a filter, a mask, a pattern, a linked picture.
  public let isComplete: Bool
  let box: CGRect
  let items: [VectorItem]
  /// How the page asks to stand in a frame of another shape.
  let ratio: String?

  /// Nil when the bytes are not an SVG drawing with a page to draw on.
  public init?(_ data: Data) {
    guard data.count <= 8 * 1024 * 1024, let tree = VectorTree.read(data), let root = tree.root else { return nil }
    let viewBox = VectorTransform.box(root.attributes["viewBox"])
    func side(_ key: String, _ whole: CGFloat?) -> CGFloat? {
      guard let words = root.attributes[key], !words.hasSuffix("%") else { return whole }
      return VectorLength.read(words) ?? whole
    }
    // A file that says nothing about its size gets the browser's own.
    let width = side("width", viewBox?.width) ?? 300
    let height = side("height", viewBox?.height) ?? 150
    guard width > 0, height > 0 else { return nil }
    let page = viewBox ?? CGRect(x: 0, y: 0, width: width, height: height)
    let builder = VectorBuilder(tree)
    items = builder.drawing(root, box: page)
    box = page
    // One side given and the other left out keeps the shape of the page.
    if let viewBox, root.attributes["height"] == nil || root.attributes["width"] == nil {
      let scale = root.attributes["width"] != nil ? width / viewBox.width : height / viewBox.height
      size = CGSize(width: viewBox.width * scale, height: viewBox.height * scale)
    } else {
      size = CGSize(width: width, height: height)
    }
    let named = root.elements.first { $0.name == "title" }?.words ?? root.attributes["aria-label"] ?? ""
    title = named.trimmingCharacters(in: .whitespacesAndNewlines)
    isComplete = builder.isComplete
    ratio = root.attributes["preserveAspectRatio"]
  }

  /// Draws into a part of another drawing. `stretch` fills it and gives up the shape.
  public func draw(in context: CGContext, rect: CGRect, stretch: Bool = false) {
    guard rect.width > 0, rect.height > 0 else { return }
    context.saveGState()
    context.clip(to: rect)
    context.concatenate(VectorTransform.fit(box, into: rect, stretch ? "none" : ratio))
    VectorRenderer().draw(items, in: context)
    context.restoreGState()
  }
}
