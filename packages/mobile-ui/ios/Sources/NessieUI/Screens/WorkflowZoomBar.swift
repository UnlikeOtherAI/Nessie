import SwiftUI

/// The zoom buttons under a canvas: out, back to life size, in, and everything in view.
struct WorkflowZoomBar: View {
  @Binding var viewport: WorkflowViewport
  let labels: NessieWorkflowLabels
  let center: CGPoint
  var floor: CGFloat = 0.2
  var ceiling: CGFloat = 2
  let fit: () -> Void

  var body: some View {
    HStack(spacing: NessieSpace.s4) {
      NessieIconButton(.minus, label: labels.zoomOut) { zoom(viewport.zoom / 1.25) }
      NessieButton("\(Int((viewport.zoom * 100).rounded()))%", variant: .plain) { zoom(1) }
        .accessibilityLabel(labels.reset)
      NessieIconButton(.plus, label: labels.zoomIn) { zoom(viewport.zoom * 1.25) }
      NessieIconButton(.expand, label: labels.fit, action: fit)
    }
    .frame(height: NessieSize.touchTarget)
    .padding(.horizontal, NessieSpace.s4)
  }

  private func zoom(_ value: CGFloat) {
    viewport = viewport.scaled(value, around: center, floor: floor, ceiling: ceiling)
  }
}
