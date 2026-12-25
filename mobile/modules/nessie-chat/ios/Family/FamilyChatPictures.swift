import NessieUI
import SwiftUI
import UIKit

/// One of the people or helpers a group chat's picture is drawn from.
struct FamilyChatFace {
  let id: String
  let name: String
  let isPerson: Bool
  let value: ChatValue

  /// The people first, then the helpers, and no more than the two a picture holds.
  static func of(_ chat: FamilyChat) -> [FamilyChatFace] {
    let people = chat.people.map {
      FamilyChatFace(id: $0.id, name: $0["displayName"].text, isPerson: true, value: $0)
    }
    let helpers = chat.helpers.map {
      FamilyChatFace(id: $0.id, name: $0["name"].text, isPerson: false, value: $0)
    }
    return Array((people + helpers).prefix(2))
  }

  var shape: NessieAvatarShape { isPerson ? .circle : .tile }

  /// Their own uploaded picture. A helper without one keeps the family's portrait.
  var picture: ChatAvatarSpec? {
    let attachment = value["avatarAttachmentId"].text
    if isPerson {
      return ChatAvatarSpec(
        decoding: ChatAvatarSpec.person(id: value.id, uoaSub: value["uoaSub"].text, attachment: attachment))
    }
    return attachment.isEmpty ? nil : ChatAvatarSpec(decoding: "/api/attachments/" + attachment)
  }
}

/// Two of a group's pictures in the space of one, the second over the first's corner
/// (`admin/src/family/chat/FamilyChatPicture.tsx`).
struct FamilyChatPair: View {
  let back: NessieAvatar
  let front: NessieAvatar
  let frontShape: NessieAvatarShape
  let ring: Color

  /// How much of the whole each of the two takes.
  private static let part: CGFloat = 0.64
  /// Wide enough to stay a hairline ring once the front picture is made smaller.
  private static let ringWidth = NessieSpace.s2 / part

  private var outline: AnyShape {
    frontShape == .circle
      ? AnyShape(Circle())
      : AnyShape(RoundedRectangle(cornerRadius: NessieAvatarSize.md.points * 0.25))
  }

  var body: some View {
    ZStack {
      back.scaleEffect(Self.part, anchor: .topLeading)
      front
        .overlay { outline.stroke(ring, lineWidth: Self.ringWidth).padding(-Self.ringWidth / 2) }
        .scaleEffect(Self.part, anchor: .bottomTrailing)
    }
  }

  /// The pair as one picture, for a row that takes one.
  @MainActor func image(palette: NessiePalette, scheme: ColorScheme, scale: CGFloat) -> Image? {
    let renderer = ImageRenderer(
      content: environment(\.nessiePalette, palette).environment(\.colorScheme, scheme))
    renderer.scale = scale
    return renderer.uiImage.map { Image(uiImage: $0) }
  }
}
