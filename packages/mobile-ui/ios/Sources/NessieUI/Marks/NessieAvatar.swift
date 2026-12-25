import SwiftUI

public enum NessieAvatarSize: String, CaseIterable, Sendable {
  case xs, sm, md, lg, xl, xxl

  public var points: CGFloat {
    switch self {
    case .xs: return NessieSize.avatarXs
    case .sm: return NessieSize.avatarSm
    case .md: return NessieSize.avatarMd
    case .lg: return NessieSize.avatarLg
    case .xl: return NessieSize.avatarXl
    case .xxl: return NessieSize.avatarXxl
    }
  }
}

public enum NessieAvatarShape: String, CaseIterable, Sendable {
  /// A person.
  case circle
  /// Anything that is not a person: an agent, a team, a project, an app.
  case tile
}

public enum NessiePresence: String, CaseIterable, Sendable {
  case online, away, unavailable, offline

  var tone: NessieTone {
    switch self {
    case .online: return .success
    case .away: return .warning
    case .unavailable: return .danger
    case .offline: return .neutral
    }
  }
}

/// The picture of a person, an agent, a team or a project. With no picture it shows initials or an icon
/// on a tint chosen from the name, so the same name always gets the same colour.
public struct NessieAvatar: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  private let name: String
  private let image: Image?
  private let icon: NessieIconName?
  private let size: NessieAvatarSize
  private let shape: NessieAvatarShape
  private let presence: NessiePresence?
  private let mark: NessieMarkName?

  /// `mark` puts the network or service somebody was reached through on the corner, where presence would be.
  /// The host loads the picture; the name is always spoken and decides the fallback.
  public init(
    name: String, image: Image? = nil, icon: NessieIconName? = nil, size: NessieAvatarSize = .md,
    shape: NessieAvatarShape = .circle, presence: NessiePresence? = nil, mark: NessieMarkName? = nil
  ) {
    self.name = name
    self.image = image
    self.icon = icon
    self.size = size
    self.shape = shape
    self.presence = presence
    self.mark = mark
  }

  private var initials: String {
    let words = name.split(whereSeparator: { !$0.isLetter && !$0.isNumber }).prefix(look.isOpen ? 1 : 2)
    return words.compactMap { $0.first.map(String.init) }.joined().uppercased()
  }

  private var tone: NessieTone {
    let tones: [NessieTone] = [.accent, .info, .success, .warning, .danger]
    let sum = name.unicodeScalars.reduce(0) { ($0 + Int($1.value)) % 9973 }
    return tones[sum % tones.count]
  }

  /// The colour the person has in this product, where it gives its people one.
  private var own: Color? { icon == nil ? look.people[name] : nil }

  /// Behind an icon in the open look: the plain surface, so only people have colours.
  private var plain: Bool { look.isOpen && own == nil }

  private var clip: AnyShape {
    shape == .circle ? AnyShape(Circle()) : AnyShape(RoundedRectangle.nessie(size.points * 0.25))
  }

  public var body: some View {
    let side = size.points
    let dot = max(NessieSize.dot, side * 0.28)
    Group {
      if let image, look.isOpen, shape == .tile {
        // A cut-out figure stands whole on a plain tile.
        image.resizable().scaledToFit().padding(side * 0.06)
          .frame(width: side, height: side).background(palette.surfaceRaised)
      } else if let image {
        image.resizable().scaledToFill()
      } else {
        ZStack {
          if let own {
            own.opacity(palette.scheme == .dark ? 0.21 : 0.13)
          } else {
            plain ? palette.surfaceRaised : tone.soft(palette)
          }
          if let icon {
            Image(systemName: icon.symbol).font(.system(size: side * 0.48, weight: .medium))
          } else {
            Text(initials).font(.system(size: side * 0.4, weight: .semibold)).minimumScaleFactor(0.6)
          }
        }
        .foregroundStyle(own ?? (plain ? palette.ink : tone.text(palette)))
      }
    }
    .frame(width: side, height: side)
    .clipShape(clip)
    .overlay(alignment: .bottomTrailing) {
      if let presence {
        Circle().fill(presence.tone.fill(palette))
          .frame(width: dot, height: dot)
          .overlay(Circle().strokeBorder(palette.surface, lineWidth: NessieSpace.s2))
          .offset(x: NessieSpace.s2, y: NessieSpace.s2)
      } else if let mark {
        NessieBrandMark(mark, size: .sm)
          .padding(NessieSpace.s2)
          .background(palette.surface, in: Circle())
          .offset(x: NessieSpace.s4, y: NessieSpace.s4)
      }
    }
    .accessibilityElement()
    .accessibilityLabel(name)
  }
}

/// Several people in the space of one: who is here, who is assigned. Shows the first few and counts the rest.
public struct NessieAvatarStack: View {
  @Environment(\.nessiePalette) private var palette
  private let names: [String]
  private let size: NessieAvatarSize
  private let limit: Int

  public init(names: [String], size: NessieAvatarSize = .sm, limit: Int = 3) {
    self.names = names
    self.size = size
    self.limit = limit
  }

  public var body: some View {
    let shown = Array(names.prefix(limit))
    let rest = names.count - shown.count
    HStack(spacing: -size.points * 0.2) {
      ForEach(Array(shown.enumerated()), id: \.offset) { _, name in
        NessieAvatar(name: name, size: size)
          .overlay(Circle().strokeBorder(palette.surface, lineWidth: NessieSpace.s2))
      }
      if rest > 0 {
        Text("+\(rest)")
          .nessieText(.micro, .inkMuted)
          .frame(minWidth: size.points, minHeight: size.points)
          .background(palette.surfaceSunken, in: Circle())
          .overlay(Circle().strokeBorder(palette.surface, lineWidth: NessieSpace.s2))
      }
    }
    .accessibilityElement()
    .accessibilityLabel(names.joined(separator: ", "))
  }
}
