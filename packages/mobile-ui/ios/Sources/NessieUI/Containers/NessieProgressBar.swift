import SwiftUI

/// How far a known amount of work has got. For work of unknown length use `NessieSpinner`.
public struct NessieProgressBar: View {
  @Environment(\.nessiePalette) private var palette
  private let value: Double
  private let label: String
  private let tone: NessieTone

  /// `value` runs from 0 to 1. `label` is spoken, not shown.
  public init(value: Double, label: String, tone: NessieTone = .accent) {
    self.value = value
    self.label = label
    self.tone = tone
  }

  public var body: some View {
    let fraction = min(max(value, 0), 1)
    Capsule().fill(palette.surfacePressed)
      .frame(height: NessieSpace.s6)
      .overlay(alignment: .leading) {
        GeometryReader { proxy in
          Capsule().fill(tone.fill(palette)).frame(width: proxy.size.width * fraction)
        }
      }
      .nessieAnimation(value: fraction)
      .accessibilityElement()
      .accessibilityLabel(label)
      .accessibilityValue(Text(fraction, format: .percent.precision(.fractionLength(0))))
  }
}
