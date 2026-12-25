import SwiftUI

/// A colour offered by name. The name is what a screen reader says for it.
public struct NessieSwatch: Equatable, Sendable {
  public let value: String
  public let name: String

  public init(_ value: String, name: String) {
    self.value = value
    self.name = name
  }
}

/// A pair worth checking: what the chosen colour is read against, and what that pair is.
public struct NessieContrastCheck: Equatable, Sendable {
  public let label: String
  public let against: String

  public init(_ label: String, against: String) {
    self.label = label
    self.against = against
  }
}

/// One colour: swatches to tap, hue, saturation and lightness to drag, and a hex field for the value a brand
/// guide gives. `onChange` only ever gets a lower-case `#rrggbb`; what is typed counts when it is submitted or
/// the field is left, and anything that is not a colour says so.
public struct NessieColorPicker: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  @Environment(\.isEnabled) private var isEnabled
  @FocusState private var typing: Bool
  @State private var draft = ""
  @State private var sliders = NessieColorMath.HSL(hue: 0, saturation: 0, lightness: 0)
  @State private var refused = false
  private let label: String
  private let value: String
  private let swatches: [NessieSwatch]
  private let checks: [NessieContrastCheck]
  private let onChange: (String) -> Void

  public init(
    _ label: String, value: String, swatches: [NessieSwatch] = [], checks: [NessieContrastCheck] = [],
    onChange: @escaping (String) -> Void
  ) {
    self.label = label
    self.value = value
    self.swatches = swatches
    self.checks = checks
    self.onChange = onChange
  }

  private var current: String { NessieColorMath.normalise(value) ?? "#000000" }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      HStack(spacing: NessieSpace.s12) {
        disc(NessieColorMath.hex(sliders), side: NessieSize.controlRegular).accessibilityHidden(true)
        TextField("#rrggbb", text: $draft)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .focused($typing)
          .onSubmit(commit)
          .nessieText(.mono, .ink)
          .modifier(NessieFieldChrome(focused: typing, hasError: refused))
          .accessibilityLabel("\(label), \(strings.hexColour)")
      }
      if refused { Text(strings.invalidColour).nessieText(.footnote, .dangerText) }
      if !swatches.isEmpty { grid }
      slider(strings.hue, value: $sliders.hue, to: 360)
      slider(strings.saturation, value: $sliders.saturation, to: 1)
      slider(strings.lightness, value: $sliders.lightness, to: 1)
      ForEach(checks.indices, id: \.self) { index in check(checks[index]) }
    }
    .opacity(isEnabled ? 1 : NessieOpacity.disabled)
    .onAppear { follow(value) }
    .onChange(of: value) { _, next in follow(next) }
    .onChange(of: typing) { _, focused in if !focused { commit() } }
  }

  /// The field and the sliders follow the colour, except where they already describe it: a grey keeps its hue.
  private func follow(_ next: String) {
    let colour = NessieColorMath.normalise(next) ?? "#000000"
    draft = colour
    refused = false
    if NessieColorMath.hex(sliders) != colour { sliders = NessieColorMath.hsl(colour) }
  }

  private func commit() {
    guard draft != current else { return }
    guard let colour = NessieColorMath.normalise(draft) else {
      refused = true
      return
    }
    refused = false
    draft = colour
    onChange(colour)
  }

  private var grid: some View {
    LazyVGrid(columns: [GridItem(.adaptive(minimum: NessieSize.touchTarget), spacing: NessieSpace.s4)]) {
      ForEach(swatches.indices, id: \.self) { index in
        let swatch = swatches[index]
        let chosen = NessieColorMath.normalise(swatch.value) == current
        Button { onChange(NessieColorMath.normalise(swatch.value) ?? current) } label: {
          disc(swatch.value, side: NessieSize.controlCompact)
            .overlay {
              if chosen { Circle().stroke(palette.ink, lineWidth: NessieSpace.s2).padding(-NessieSpace.s4) }
            }
            .frame(width: NessieSize.touchTarget, height: NessieSize.touchTarget)
        }
        .buttonStyle(.nessieFade)
        .accessibilityLabel(swatch.name)
        .accessibilityAddTraits(chosen ? .isSelected : [])
      }
    }
  }

  private func disc(_ colour: String, side: CGFloat) -> some View {
    Circle()
      .fill(NessieColor.css(colour) ?? palette.surfaceSunken)
      .overlay(Circle().strokeBorder(palette.border, lineWidth: NessieSize.borderWidth))
      .frame(width: side, height: side)
  }

  private func slider(_ title: String, value: Binding<Double>, to limit: Double) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s2) {
      Text(title).nessieText(.footnote, .inkMuted).accessibilityHidden(true)
      Slider(value: value, in: 0...limit, step: limit / 100) { editing in
        if !editing { onChange(NessieColorMath.hex(sliders)) }
      }
      .tint(palette.accent)
      .accessibilityLabel("\(label), \(title)")
      .accessibilityValue(String(Int((value.wrappedValue * (limit > 1 ? 1 : 100)).rounded())))
      .accessibilityAdjustableAction { direction in
        let step = limit / 20 * (direction == .increment ? 1 : -1)
        value.wrappedValue = min(limit, max(0, value.wrappedValue + step))
        onChange(NessieColorMath.hex(sliders))
      }
    }
  }

  /// The ratio of one pair, marked when it is under what small text needs (4.5 to 1).
  private func check(_ pair: NessieContrastCheck) -> some View {
    let ratio = NessieColorMath.contrast(current, pair.against)
    return HStack(spacing: NessieSpace.s8) {
      NessieIcon(ratio < 4.5 ? .warning : .checkCircle, size: .sm, role: ratio < 4.5 ? .warningText : .successText)
      Text("\(pair.label) · \(ratio.formatted(.number.precision(.fractionLength(1)))):1")
        .nessieText(.footnote, .inkMuted)
    }
    .accessibilityElement(children: .combine)
  }
}
