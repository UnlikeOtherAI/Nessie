import SwiftUI

/// The filled system button. A page colours its words with its own ink, which the system's style would
/// also put on the fill, so the words get theirs back here.
struct ProminentButtonStyle: PrimitiveButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    ProminentButton(configuration: configuration)
  }
}

private struct ProminentButton: View {
  let configuration: PrimitiveButtonStyleConfiguration
  @Environment(\.isEnabled) private var enabled

  var body: some View {
    Button(configuration).buttonStyle(.borderedProminent)
      .foregroundStyle(enabled ? AnyShapeStyle(.white) : AnyShapeStyle(.secondary))
  }
}

extension PrimitiveButtonStyle where Self == ProminentButtonStyle {
  static var prominent: ProminentButtonStyle { ProminentButtonStyle() }
}
