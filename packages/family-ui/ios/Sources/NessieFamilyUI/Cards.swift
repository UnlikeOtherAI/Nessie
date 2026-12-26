import NessieUI
import SwiftUI

/// Something with several things to do about it, kept together by a fine line: a helper.
public struct FamCard<Content: View>: View {
  @Environment(\.famPalette) private var palette
  private let content: Content

  public init(@ViewBuilder content: () -> Content) { self.content = content() }

  public var body: some View {
    VStack(alignment: .leading, spacing: FamSpace.inner) { content }
      .padding(FamSpace.pad)
      .frame(maxWidth: .infinity, alignment: .leading)
      .overlay {
        RoundedRectangle(cornerRadius: FamRadius.tile, style: .continuous).strokeBorder(palette.line, lineWidth: 1)
      }
  }
}

/// Something allowed or not: it saves when it is pressed. Without `change` it only says how it stands.
public struct FamSwitchRow: View {
  @Environment(\.famPalette) private var palette
  private let title: String
  private let note: String?
  private let isOn: Bool
  private let isBusy: Bool
  private let change: ((Bool) -> Void)?

  public init(
    _ title: String, note: String? = nil, isOn: Bool, isBusy: Bool = false, change: ((Bool) -> Void)? = nil
  ) {
    self.title = title
    self.note = note
    self.isOn = isOn
    self.isBusy = isBusy
    self.change = change
  }

  private var words: some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(title).famText(.note, \.ink)
      if let note, !note.isEmpty { Text(note).famText(.small, \.inkMuted) }
    }
    .fixedSize(horizontal: false, vertical: true)
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  public var body: some View {
    Group {
      if let change {
        Toggle(isOn: Binding(get: { isOn }, set: change)) { words }.tint(palette.action).disabled(isBusy)
      } else {
        words.accessibilityElement(children: .combine)
      }
    }
    .padding(.vertical, FamSpace.small)
    .frame(minHeight: 44)
  }
}

/// A person's own colour, picked from the six.
public struct FamColourChoice: View {
  @Environment(\.famPalette) private var palette
  private let chosen: FamPersonColour?
  private let name: (FamPersonColour) -> String
  private let choose: (FamPersonColour) -> Void

  public init(
    chosen: FamPersonColour?, name: @escaping (FamPersonColour) -> String, choose: @escaping (FamPersonColour) -> Void
  ) {
    self.chosen = chosen
    self.name = name
    self.choose = choose
  }

  public var body: some View {
    HStack(spacing: 10) {
      ForEach(FamPersonColour.allCases.filter { $0 != .family }, id: \.self) { colour in
        let isChosen = colour == chosen
        Button { choose(colour) } label: {
          Circle().fill(colour.ink(palette))
            .frame(width: 34, height: 34)
            .padding(4)
            .overlay { if isChosen { Circle().strokeBorder(palette.ink, lineWidth: 2) } }
            .frame(minWidth: 44, minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.nessieFade)
        .accessibilityLabel(name(colour))
        .accessibilityAddTraits(isChosen ? .isSelected : [])
      }
    }
  }
}
