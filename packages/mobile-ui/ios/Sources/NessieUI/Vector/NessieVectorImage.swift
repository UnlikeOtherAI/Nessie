import SwiftUI

extension NessieVectorDocument {
  func draw(_ context: GraphicsContext, viewport: WorkflowViewport) {
    context.withCGContext { drawing in
      drawing.saveGState()
      drawing.translateBy(x: viewport.offset.x, y: viewport.offset.y)
      drawing.scaleBy(x: viewport.zoom, y: viewport.zoom)
      draw(in: drawing, rect: CGRect(origin: .zero, size: size))
      drawing.restoreGState()
    }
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
