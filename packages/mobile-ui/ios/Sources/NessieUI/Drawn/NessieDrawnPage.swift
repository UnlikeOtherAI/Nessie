import SwiftUI
import UIKit

/// A place on a drawn page to scroll to: the box of that name. A new `turn` goes there again.
public struct NessieDrawnReach: Equatable, Sendable {
  let name: String
  public let turn: Int

  public init(_ name: String, turn: Int = 0) {
    self.name = name
    self.turn = turn
  }
}

/// Shows a page that somebody else designed, a wireframe or an HTML file, drawn by the phone itself: fitted into its
/// column, or filling its space with pan and zoom. It keeps the page's own colours in light and dark.
public struct NessieDrawnPage: View {
  private let document: NessieDrawnDocument
  private let pictures: [String: UIImage]
  private let label: String
  private let style: NessieDiagramStyle
  private let labels: NessieWorkflowLabels?
  private let reach: NessieDrawnReach?
  private let onAction: ((String) -> Void)?

  @State private var width: CGFloat = 0
  @State private var scene: DrawnShown?
  /// Where the last tap was: a layer that it opens stands around it.
  @State private var touched: CGFloat = 0

  /// `pictures` are the ones the host could read for `document.pictures`. `labels` names the zoom buttons of an
  /// explorable page. `reach` scrolls whatever a fitted page stands in to one of its boxes. `onAction` gets the name
  /// of what was tapped.
  public init(
    _ document: NessieDrawnDocument, pictures: [String: UIImage] = [:], label: String = "",
    style: NessieDiagramStyle = .fitted, labels: NessieWorkflowLabels? = nil, reach: NessieDrawnReach? = nil,
    onAction: ((String) -> Void)? = nil
  ) {
    self.document = document
    self.pictures = pictures
    self.label = label
    self.style = style
    self.labels = labels
    self.reach = reach
    self.onAction = onAction
  }

  public var body: some View {
    Group {
      if let scene {
        switch style {
        case .fitted: column(scene)
        case .explorable: explorer(scene)
        }
      } else {
        NessieSkeleton(.detail)
      }
    }
    .frame(maxWidth: .infinity)
    .background {
      GeometryReader { proxy in
        Color.clear.onChange(of: proxy.size.width, initial: true) { _, next in width = next }
      }
    }
    .task(id: DrawnRequest(document: document, width: width, pictures: pictures.keys.sorted())) { await layOut() }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(label)
  }

  private var ground: Color {
    document.page.fill.flatMap(VectorColor.read).map { Color(cgColor: $0.cgColor) } ?? .white
  }

  @MainActor private func layOut() async {
    guard width > 0 else { return }
    let page = document.page
    let ruler = DrawnTextRuler(pictures: pictures.mapValues(\.size))
    let room = width
    let height = scene?.scene.size.height ?? 0
    let window = page.window ?? height
    let top = page.layers?.isEmpty == false ? min(max(0, touched - window / 2), max(0, height - window)) : 0
    let next = await Task.detached(priority: .userInitiated) {
      let laid = DrawnScene(page, width: room, top: top, ruler: ruler)
      return DrawnShown(scene: laid, spots: DrawnSpot.read(laid))
    }.value
    guard !Task.isCancelled else { return }
    scene = next
  }

  private func tap(_ point: CGPoint, zoom: CGFloat) {
    guard let onAction, let scene else { return }
    touched = point.y
    let found = scene.scene.action(at: point, slack: NessieSpace.s12 / max(zoom, 0.01)) { place, point in
      let inside = DrawnPainter.inside(place.frame, place.chrome(place.frame.width))
      let lines = place.lines ?? DrawnLines(place.box, width: inside.width)
      return lines.action(at: CGPoint(x: point.x - inside.minX, y: point.y - inside.minY))
    }
    if let found { onAction(found) }
  }

  // MARK: Fitted

  /// The page in strips, so that only the ones on screen are drawn.
  private func column(_ shown: DrawnShown) -> some View {
    let size = shown.scene.size
    let zoom = min(1, width / max(1, size.width))
    let strip: CGFloat = 640
    let whole = size.height * zoom
    let count = max(1, Int((whole / strip).rounded(.up)))
    return LazyVStack(spacing: 0) {
      ForEach(0..<count, id: \.self) { index in
        let top = CGFloat(index) * strip
        let view = WorkflowViewport(
          zoom: zoom, offset: CGPoint(x: (width - size.width * zoom) / 2, y: -top))
        DrawnSheet(shown: shown, pictures: pictures, viewport: view)
          .frame(height: max(1, min(strip, whole - top)))
          .contentShape(Rectangle())
          .modifier(DrawnTap(isOn: onAction != nil) { tap(view.world($0), zoom: zoom) })
          .overlay {
            DrawnSpots(
              spots: shown.spots.filter { $0.frame.minY * zoom >= top && $0.frame.minY * zoom < top + strip },
              viewport: view, act: onAction)
          }
          .background(ground)
      }
    }
    .overlay(alignment: .topLeading) {
      if let reach, let place = shown.scene.root.find(reach.name) {
        DrawnReacher(reach: reach).frame(width: 1, height: 1).padding(.top, max(0, place.frame.minY * zoom))
          .allowsHitTesting(false).accessibilityHidden(true)
      }
    }
  }

  // MARK: Explorable

  private func explorer(_ shown: DrawnShown) -> some View {
    let zoom = min(1, width / max(1, shown.scene.size.width))
    return DrawingExplorer(size: shown.scene.size, labels: labels, ceiling: 6, reads: true,
                           tap: { tap($0, zoom: zoom) }, picture: { view in
      DrawnSheet(shown: shown, pictures: pictures, viewport: view)
        .overlay { DrawnSpots(spots: shown.spots, viewport: view, act: onAction) }
        .clipped()
    })
    .background(ground)
  }
}

/// What a laid out page depends on.
private struct DrawnRequest: Equatable {
  let document: NessieDrawnDocument
  let width: CGFloat
  let pictures: [String]
}

struct DrawnShown: @unchecked Sendable {
  let scene: DrawnScene
  let spots: [DrawnSpot]
}

/// The part of a page that a view of it shows.
private struct DrawnSheet: View {
  let shown: DrawnShown
  let pictures: [String: UIImage]
  let viewport: WorkflowViewport

  var body: some View {
    Canvas { context, room in
      let from = viewport.world(.zero)
      let into = viewport.world(CGPoint(x: room.width, y: room.height))
      let painter = DrawnPainter(
        pictures: pictures, visible: CGRect(x: from.x, y: from.y, width: into.x - from.x, height: into.y - from.y))
      context.withCGContext { drawing in
        drawing.saveGState()
        drawing.translateBy(x: viewport.offset.x, y: viewport.offset.y)
        drawing.scaleBy(x: viewport.zoom, y: viewport.zoom)
        painter.draw(shown.scene.root, in: drawing)
        for layer in shown.scene.layers { painter.draw(layer, in: drawing) }
        drawing.restoreGState()
      }
    }
  }
}

/// A page that does nothing leaves its taps to what is around it.
private struct DrawnTap: ViewModifier {
  let isOn: Bool
  let act: (CGPoint) -> Void

  func body(content: Content) -> some View {
    if isOn { content.onTapGesture { act($0) } } else { content }
  }
}
