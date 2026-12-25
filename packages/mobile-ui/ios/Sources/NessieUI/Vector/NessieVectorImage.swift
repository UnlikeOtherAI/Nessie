import SwiftUI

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

  func draw(_ context: GraphicsContext, viewport: WorkflowViewport) {
    context.withCGContext { drawing in
      drawing.saveGState()
      drawing.translateBy(x: viewport.offset.x, y: viewport.offset.y)
      drawing.scaleBy(x: viewport.zoom, y: viewport.zoom)
      draw(in: drawing, rect: CGRect(origin: .zero, size: size))
      drawing.restoreGState()
    }
  }

  /// Draws into a part of another drawing. `stretch` fills it and gives up the shape.
  func draw(in context: CGContext, rect: CGRect, stretch: Bool = false) {
    guard rect.width > 0, rect.height > 0 else { return }
    context.saveGState()
    context.clip(to: rect)
    context.concatenate(VectorTransform.fit(box, into: rect, stretch ? "none" : ratio))
    VectorRenderer().draw(items, in: context)
    context.restoreGState()
  }
}

/// Shows a drawing at any size without blurring: fitted into its column, or filling its space with pan and zoom.
public struct NessieVectorImage: View {
  private let document: NessieVectorDocument
  private let label: String
  private let style: NessieDiagramStyle
  private let paper: Bool
  private let labels: NessieWorkflowLabels?
  private let onExpand: (() -> Void)?

  /// `label` is read out; the file's own title stands in for an empty one. `labels` names the zoom buttons of an
  /// explorable drawing. `paper` puts the drawing on white, the ground its colours were chosen for.
  public init(
    _ document: NessieVectorDocument, label: String = "", style: NessieDiagramStyle = .fitted, paper: Bool = true,
    labels: NessieWorkflowLabels? = nil, onExpand: (() -> Void)? = nil
  ) {
    self.document = document
    self.label = label.isEmpty ? document.title : label
    self.style = style
    self.paper = paper
    self.labels = labels
    self.onExpand = onExpand
  }

  public var body: some View {
    Group {
      switch style {
      case .fitted: fitted
      case .explorable:
        DrawingExplorer(size: document.size, labels: labels, ceiling: 16) { view in
          Canvas { context, _ in document.draw(context, viewport: view) }.clipped()
        }
      }
    }
    .background(ground, in: RoundedRectangle(cornerRadius: style == .fitted && paper ? NessieRadius.lg : 0))
    .accessibilityElement(children: style == .fitted ? .ignore : .contain)
    .accessibilityLabel(label)
    .accessibilityAddTraits(.isImage)
    .modifier(VectorTap(action: onExpand))
  }

  // The drawing's own colours are meant for a page, in dark mode too.
  private var ground: Color { paper ? .white : .clear }

  private var fitted: some View {
    VectorFrame(content: document.size, padding: paper ? NessieSpace.s12 : 0) {
      Canvas { context, room in
        let padding = paper ? NessieSpace.s12 : 0
        document.draw(context, viewport: .fit(
          CGRect(origin: .zero, size: document.size), size: room, padding: padding, floor: 0.0001))
      }
    }
    .contentShape(Rectangle())
  }
}

/// A drawing nobody can open larger leaves its taps to what is around it.
private struct VectorTap: ViewModifier {
  let action: (() -> Void)?

  func body(content: Content) -> some View {
    if let action {
      content.onTapGesture(perform: action).accessibilityAddTraits(.isButton).accessibilityAction { action() }
    } else {
      content
    }
  }
}

/// As wide as the drawing wants to be and the column lets it, and as tall as it then needs.
private struct VectorFrame: Layout {
  let content: CGSize
  let padding: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let wanted = content.width + 2 * padding
    let width = min(wanted, proposal.width.map { $0.isFinite ? $0 : wanted } ?? wanted)
    let zoom = min(1, max(0, width - 2 * padding) / content.width)
    return CGSize(width: width, height: content.height * zoom + 2 * padding)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for view in subviews { view.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size)) }
  }
}
