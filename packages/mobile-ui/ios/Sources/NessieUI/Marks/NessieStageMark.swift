import SwiftUI

/// The faces a stage of a pipeline may wear.
public enum NessieFace: String, CaseIterable, Sendable {
  case smile, smilePlus, laugh, meh, frown, annoyed

  var mark: NessieMarkName {
    switch self {
    case .smile: return .faceSmile
    case .smilePlus: return .faceSmilePlus
    case .laugh: return .faceLaugh
    case .meh: return .faceMeh
    case .frown: return .faceFrown
    case .annoyed: return .faceAnnoyed
    }
  }
}

/// How a stage looks: a face or an icon, in the stage's own colour when it has one and the tone otherwise.
public struct NessieStage: Equatable, Sendable {
  public var face: NessieFace?
  public var icon: NessieIconName
  /// A CSS colour the stage's owner chose.
  public var color: String?
  public var tone: NessieTone

  public init(
    face: NessieFace? = nil, icon: NessieIconName = .lifecycleStage, color: String? = nil, tone: NessieTone = .neutral
  ) {
    self.face = face
    self.icon = icon
    self.color = color
    self.tone = tone
  }

  func tint(_ palette: NessiePalette) -> Color {
    color.flatMap(NessieColor.css) ?? (tone == .neutral ? palette.inkSubtle : tone.fill(palette))
  }
}

/// The mark of one stage, the same in pickers, lists, menus and pills. Give it a `label` where the stage's
/// name is not printed beside it.
public struct NessieStageMark: View {
  @Environment(\.nessiePalette) private var palette
  private let stage: NessieStage
  private let size: NessieIconSize
  private let label: String?

  public init(_ stage: NessieStage, size: NessieIconSize = .md, label: String? = nil) {
    self.stage = stage
    self.size = size
    self.label = label
  }

  public var body: some View {
    if let face = stage.face {
      NessieBrandMark(face.mark, size: size, tint: stage.tint(palette), label: label)
    } else {
      NessieIcon(stage.icon, size: size, label: label).foregroundStyle(stage.tint(palette))
    }
  }
}
