import NessieUI
import SwiftUI

/// Whose model something is: the provider's icon, and the account's initials where two accounts share one icon.
struct T3Mark: Decodable, Hashable, Sendable {
  let driver, label: String
  var initials, color, name, summary: String?
}

struct T3ProviderIcon: View {
  @Environment(\.t3Look) private var look
  let mark: T3Mark
  var size: CGFloat = 16
  /// The colour behind the icon, which rings the initials.
  var ground: T3Look.Ink = .screen
  /// The icon stays centred in its place and the initials hang outside it.
  var corner = false

  private var side: CGFloat { size * look.scale }

  var body: some View {
    HStack(alignment: .bottom, spacing: -4) {
      icon.frame(width: side, height: side)
      if !corner { badge.padding(.bottom, -3) }
    }
    .overlay(alignment: .bottomLeading) {
      if corner { badge.fixedSize().offset(x: side - 4, y: 3) }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(mark.label)
  }

  @ViewBuilder private var icon: some View {
    if let name = t3ProviderMark(mark.driver) {
      // Codex, Cursor and the like are drawn in ink; Claude and Gemini keep their colour.
      let coloured: Set<NessieMarkName> = [.claude, .gemini, .kiro, .muse]
      NessieBrandMark(name, points: side, tint: coloured.contains(name) ? nil : look[.foreground])
    } else {
      Image(systemName: "cpu").resizable().scaledToFit().foregroundStyle(look[.muted])
    }
  }

  @ViewBuilder private var badge: some View {
    if let initials = mark.initials, !initials.isEmpty {
      let small = size < 18
      let accent = mark.color.flatMap { NessieColor.css($0) }
      Text(initials)
        .font(.system(size: small ? 9 : 10, weight: .bold)).kerning(0.3).lineLimit(1)
        .foregroundStyle(accent.map { ChatPalette.readableInk(on: $0) } ?? look[.badgeInk])
        .padding(.horizontal, 3).frame(minWidth: small ? 12 : 13, minHeight: small ? 12 : 13)
        .background(accent ?? look[.badge], in: .rect(cornerRadius: 4))
        .padding(1.5).background(look[ground], in: .rect(cornerRadius: 5.5))
        .fixedSize()
    }
  }
}

/// The symbols T3 puts before a tool call, by the name its rules give them.
struct T3RowSymbol: View {
  @Environment(\.t3Look) private var look
  let icon: String
  var ink: T3Look.Ink = .muted

  private static let symbols = [
    "agent": "person.2", "warning": "exclamationmark.triangle", "browser": "safari", "check": "checkmark",
    "command": "terminal", "computer": "macwindow", "code": "chevron.left.forwardslash.chevron.right",
    "edit": "square.and.pencil", "eye": "eye", "globe": "globe", "search": "magnifyingglass", "stop": "stop.fill",
    "hammer": "hammer", "lock": "lock", "message": "bubble.left", "close": "xmark", "wrench": "wrench",
    "zap": "bolt", "brain": "brain", "device": "iphone", "pull": "arrow.triangle.pull", "image": "photo"
  ]

  var body: some View {
    Group {
      if icon == "t3" {
        NessieBrandMark(.t3code, points: 14 * look.scale, tint: look[ink])
      } else {
        Image(systemName: Self.symbols[icon] ?? "wrench").font(look.symbol(14, .medium)).foregroundStyle(look[ink])
      }
    }
    .frame(width: 24 * look.scale).accessibilityHidden(true)
  }
}

/// A chevron that turns when its row opens.
struct T3Chevron: View {
  @Environment(\.t3Look) private var look
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let open: Bool
  var size: CGFloat = 11
  /// A row that opens to the side points right while closed; one that opens in place points down.
  var sideways = false

  var body: some View {
    Image(systemName: sideways ? "chevron.right" : "chevron.down")
      .font(look.symbol(size, .medium)).foregroundStyle(look[.muted])
      .rotationEffect(.degrees(open ? (sideways ? 90 : 180) : 0))
      .animation(reduceMotion ? nil : .easeInOut(duration: 0.18), value: open)
      .accessibilityHidden(true)
  }
}

/// The light that passes over the words of something still running.
struct T3Shimmer: ViewModifier {
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  let live: Bool
  @State private var phase: CGFloat = -0.4

  func body(content: Content) -> some View {
    if live && !reduceMotion {
      content.mask {
        LinearGradient(
          stops: [
            .init(color: .black.opacity(0.55), location: phase - 0.3), .init(color: .black, location: phase),
            .init(color: .black.opacity(0.55), location: phase + 0.3)
          ], startPoint: .leading, endPoint: .trailing)
      }
      .onAppear {
        withAnimation(.linear(duration: 1.6).repeatForever(autoreverses: false)) { phase = 1.4 }
      }
    } else {
      content
    }
  }
}
