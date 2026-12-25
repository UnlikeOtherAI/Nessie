import SwiftUI

/// A diagram to read: fitted to the column, or filling its space with pan and zoom.
/// The words are measured and placed here, so moving the picture never lays it out again.
struct DiagramCanvas: View {
  let diagram: NessieDiagram
  let style: NessieDiagramStyle
  let labels: NessieWorkflowLabels
  let onOpen: ((String) -> Void)?
  let onExpand: (() -> Void)?
  @Environment(\.nessiePalette) private var palette
  @Environment(\.dynamicTypeSize) private var textSize

  var body: some View {
    let words = DiagramWords(textSize)
    let layout = DiagramPlacer.layout(diagram, sizes: words.sizes(diagram))
    let picture = DiagramPicture(
      drawing: DiagramDrawing(
        diagram: diagram, layout: layout, words: words, palette: palette, paper: palette.surfaceSunken),
      onOpen: onOpen)
    switch style {
    case .fitted: fitted(picture, layout)
    case .explorable:
      DrawingExplorer(size: layout.size, labels: labels, tap: { point in
        if let id = layout.opening(diagram, at: point, zoom: nil) { onOpen?(id) }
      }, picture: { picture.at($0) })
      .background(palette.surfaceSunken)
    }
  }

  private func fitted(_ picture: DiagramPicture, _ layout: DiagramLayout) -> some View {
    DiagramFrame(content: layout.size) {
      GeometryReader { proxy in
        let view = DiagramFrame.viewport(layout.size, in: proxy.size)
        picture.at(view)
          .onTapGesture { point in
            // A box too small to hit with a finger is not a button; the larger picture is.
            if let onOpen, let id = layout.opening(diagram, at: view.world(point), zoom: view.zoom) {
              onOpen(id)
            } else {
              onExpand?()
            }
          }
      }
    }
    .background(palette.surfaceSunken, in: RoundedRectangle(cornerRadius: NessieRadius.lg))
  }
}

/// The drawing, and the same nodes as elements a screen reader walks through.
struct DiagramPicture {
  let drawing: DiagramDrawing
  let onOpen: ((String) -> Void)?

  func at(_ viewport: WorkflowViewport) -> some View {
    Canvas { context, _ in drawing.draw(&context, viewport: viewport) }
      .clipped()
      .contentShape(Rectangle())
      .accessibilityLabel(drawing.diagram.name)
      .accessibilityChildren {
        ForEach(drawing.diagram.nodes) { node in
          let words = [node.title, node.caption].filter { !$0.isEmpty }.joined(separator: ", ")
          if node.opens, let onOpen {
            Button(words) { onOpen(node.id) }
          } else {
            Text(words)
          }
        }
      }
  }
}

extension DiagramLayout {
  /// The node a tap opens. With a zoom, only one large enough on screen to be a target.
  func opening(_ diagram: NessieDiagram, at point: CGPoint, zoom: CGFloat?) -> String? {
    diagram.nodes.last { node in
      guard node.opens, let rect = nodes[node.id], rect.contains(point) else { return false }
      return zoom.map { rect.height * $0 >= NessieSize.touchTarget * 0.8 } ?? true
    }?.id
  }
}

/// As wide as it may be, and as tall as the picture then needs, up to the height of a canvas.
struct DiagramFrame: Layout {
  static let padding = NessieSpace.s12
  let content: CGSize

  static func viewport(_ content: CGSize, in size: CGSize) -> WorkflowViewport {
    .fit(CGRect(origin: .zero, size: content), size: size, padding: padding, floor: 0.05)
  }

  static func height(_ content: CGSize, width: CGFloat) -> CGFloat {
    let zoom = min(1, max(0.05, (width - 2 * padding) / max(1, content.width)))
    return min(NessieSize.workflowHeight, content.height * zoom + 2 * padding)
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let natural = content.width + 2 * Self.padding
    let width = proposal.width.map { $0.isFinite ? $0 : natural } ?? natural
    return CGSize(width: width, height: Self.height(content, width: width))
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    for view in subviews { view.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size)) }
  }
}
