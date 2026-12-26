import SwiftUI

/// A drawing that fills its space: drag to move, pinch or press to zoom. It draws itself for every view of it, so
/// it stays sharp at any size.
struct DrawingExplorer<Picture: View>: View {
  let size: CGSize
  var labels: NessieWorkflowLabels?
  var ceiling: CGFloat = 2
  /// Opens at the top of a drawing that is read downwards, as wide as the space, instead of showing all of it.
  var reads = false
  /// Gets the place of a tap in the drawing's own units.
  var tap: (CGPoint) -> Void = { _ in }
  @ViewBuilder let picture: (WorkflowViewport) -> Picture
  @Environment(\.nessiePalette) private var palette
  @State private var viewport = WorkflowViewport()
  @State private var start: WorkflowViewport?
  @State private var lowest: CGFloat = 0.2

  var body: some View {
    GeometryReader { proxy in
      let room = proxy.size
      picture(viewport)
        .contentShape(Rectangle())
        .onTapGesture { tap(viewport.world($0)) }
        .highPriorityGesture(drag)
        .simultaneousGesture(magnify(room))
        .onChange(of: room, initial: true) { _, next in fit(next) }
        .onChange(of: size) { old, next in
          // A page that grew while it was being read stays where it is.
          if !reads || old.width != next.width { fit(room) }
        }
        .overlay(alignment: .bottomLeading) {
          if let labels {
            WorkflowZoomBar(
              viewport: $viewport, labels: labels, center: CGPoint(x: room.width / 2, y: room.height / 2),
              floor: lowest, ceiling: ceiling) { fit(room) }
              // Solid: the drawing runs underneath it.
              .background(palette.surface, in: RoundedRectangle.nessie(NessieRadius.md))
              .nessieElevation(.floating)
              .padding(NessieSpace.s8)
          }
        }
    }
  }

  private func fit(_ room: CGSize) {
    viewport = .fit(CGRect(origin: .zero, size: size), size: room, padding: NessieSpace.s16, floor: 0.01)
    lowest = min(0.2, viewport.zoom)
    guard reads, size.width > 0, room.width > 0 else { return }
    let zoom = min(1, room.width / size.width)
    viewport.zoom = zoom
    viewport.offset = CGPoint(x: (room.width - size.width * zoom) / 2, y: 0)
  }

  private var drag: some Gesture {
    DragGesture(minimumDistance: NessieSpace.s4)
      .onChanged { value in
        let initial = start ?? viewport
        start = initial
        viewport.offset = CGPoint(x: initial.offset.x + value.translation.width,
                                  y: initial.offset.y + value.translation.height)
      }
      .onEnded { _ in start = nil }
  }

  private func magnify(_ room: CGSize) -> some Gesture {
    MagnifyGesture().onChanged { value in
      let initial = start ?? viewport
      start = initial
      let pivot = CGPoint(x: room.width * value.startAnchor.x, y: room.height * value.startAnchor.y)
      viewport = initial.scaled(initial.zoom * value.magnification, around: pivot, floor: lowest, ceiling: ceiling)
    }.onEnded { _ in start = nil }
  }
}
