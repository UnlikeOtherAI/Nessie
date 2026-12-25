import SwiftUI

/// What a tile has of its picture so far.
public enum NessiePictureState {
  case loading
  case failed
  case ready(Image)
}

/// Pictures to choose from, as many to a row as fit. Fill it with `NessiePictureTile`s.
public struct NessiePictureGrid<Content: View>: View {
  private let content: Content

  public init(@ViewBuilder content: () -> Content) { self.content = content() }

  public var body: some View {
    LazyVGrid(
      columns: [GridItem(.adaptive(minimum: NessieSize.pictureTile), spacing: NessieSpace.s12, alignment: .top)],
      spacing: NessieSpace.s12
    ) { content }
  }
}

/// One picture of a grid with its name under it. A picture that could not be read can still be chosen by name.
public struct NessiePictureTile: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  private let name: String
  private let picture: NessiePictureState
  private let isSelected: Bool
  private let action: () -> Void

  public init(_ name: String, picture: NessiePictureState, isSelected: Bool = false, action: @escaping () -> Void) {
    self.name = name
    self.picture = picture
    self.isSelected = isSelected
    self.action = action
  }

  private var state: String {
    switch picture {
    case .loading: return strings.loading
    case .failed: return strings.pictureFailed
    case .ready: return ""
    }
  }

  @ViewBuilder private var face: some View {
    switch picture {
    case .loading: ProgressView().tint(palette.inkSubtle)
    case .failed: NessieIcon(.warning, size: .lg).foregroundStyle(palette.inkSubtle)
    case .ready(let image): image.resizable().scaledToFill()
    }
  }

  public var body: some View {
    let shape = RoundedRectangle(cornerRadius: NessieRadius.md)
    Button(action: action) {
      VStack(spacing: NessieSpace.s4) {
        palette.surfaceSunken
          .aspectRatio(4 / 3, contentMode: .fit)
          .overlay { face }
          .clipShape(shape)
          .overlay { shape.strokeBorder(isSelected ? palette.accent : palette.border, lineWidth: isSelected ? 2 : 1) }
          .overlay(alignment: .topTrailing) {
            if isSelected {
              NessieIcon(.checkCircle, size: .lg).foregroundStyle(palette.accent).padding(NessieSpace.s4)
            }
          }
        Text(name).nessieText(.footnote, .ink).lineLimit(2).multilineTextAlignment(.center)
      }
    }
    .buttonStyle(.nessiePressable)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(name)
    .accessibilityValue(state)
    .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
    .accessibilityAction { action() }
  }
}
