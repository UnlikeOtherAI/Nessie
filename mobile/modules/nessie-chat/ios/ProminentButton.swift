import SwiftUI

/// The filled system button in the theme's accent. A page colours its words with its own ink and its links with a
/// tint, and the system's style would put both on the button.
struct ProminentButtonStyle: PrimitiveButtonStyle {
  func makeBody(configuration: Configuration) -> some View {
    ProminentButton(configuration: configuration)
  }
}

private struct ProminentButton: View {
  let configuration: PrimitiveButtonStyleConfiguration
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.isEnabled) private var enabled

  private var destructive: Bool { configuration.role == .destructive }

  var body: some View {
    Button(configuration).buttonStyle(.borderedProminent)
      .tint(destructive ? palette.danger : palette.contentAccent)
      .foregroundStyle(enabled ? (destructive ? .white : palette.contentOnAccent) : palette.textMuted)
  }
}

extension PrimitiveButtonStyle where Self == ProminentButtonStyle {
  static var prominent: ProminentButtonStyle { ProminentButtonStyle() }
}
