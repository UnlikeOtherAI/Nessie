import NessieUI
import SwiftUI
import UIKit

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

  private var side: CGFloat { size * look.scale }

  var body: some View {
    HStack(alignment: .bottom, spacing: -4) {
      icon.frame(width: side, height: side)
      badge.padding(.bottom, -3)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(mark.label)
  }

  /// The makers whose colours run into each other, as T3's app draws them: pictures, not marks in one ink.
  @MainActor private static let pictures = ["antigravity", "muse"].reduce(into: [String: UIImage]()) { found, name in
    found[name] = nativeStrings.path(forResource: "provider_" + name, ofType: "png")
      .flatMap(UIImage.init(contentsOfFile:))
  }

  @ViewBuilder private var icon: some View {
    if let picture = Self.pictures[mark.driver.lowercased()] {
      Image(uiImage: picture).resizable().scaledToFit()
    } else if let name = t3ProviderMark(mark.driver) {
      // Codex, Cursor and the like are drawn in ink; Claude and Gemini keep their colour.
      let coloured: Set<NessieMarkName> = [.claude, .gemini, .kiro]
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

/// An SF Symbol as T3's app draws one: fitted into a square of a set size, which stays when a reader sets larger text.
struct T3Symbol: View {
  @Environment(\.t3Look) private var look
  private let name: String
  private let size: CGFloat
  private let weight: Font.Weight
  private let scales: Bool

  init(_ name: String, _ size: CGFloat, _ weight: Font.Weight = .regular, scales: Bool = false) {
    (self.name, self.size, self.weight, self.scales) = (name, size, weight, scales)
  }

  var body: some View {
    let side = size * (scales ? look.scale : 1)
    Image(systemName: name)
      .font(.system(size: side * Self.fit(name, weight), weight: weight))
      .frame(width: side, height: side)
  }

  private struct Fit: Hashable { let name: String; let weight: Font.Weight }
  @MainActor private static var fits: [Fit: CGFloat] = [:]

  /// The font size, for each point of the square, at which the longer side of the symbol fills it.
  @MainActor private static func fit(_ name: String, _ weight: Font.Weight) -> CGFloat {
    let key = Fit(name: name, weight: weight)
    if let known = fits[key] { return known }
    let drawn = UIImage(
      systemName: name, withConfiguration: UIImage.SymbolConfiguration(
        pointSize: 14, weight: weight == .semibold ? .semibold : .regular))
    let side = max(drawn?.size.width ?? 0, drawn?.size.height ?? 0)
    let fit = side > 0 ? 14 / side : 0.8
    fits[key] = fit
    return fit
  }
}

/// The symbols T3 puts before a tool call, by the name its rules give them.
struct T3RowSymbol: View {
  @Environment(\.t3Look) private var look
  let icon: String
  var ink: T3Look.Ink = .muted

  private static let marks: [String: NessieMarkName] = ["agent": .robot, "pull": .pullRequest, "t3": .t3code]
  private static let symbols = [
    "warning": "exclamationmark.triangle", "browser": "safari", "check": "checkmark",
    "command": "terminal", "computer": "macwindow", "code": "chevron.left.forwardslash.chevron.right",
    "edit": "square.and.pencil", "eye": "eye", "globe": "globe", "search": "magnifyingglass", "stop": "stop.fill",
    "hammer": "hammer", "lock": "lock", "message": "bubble.left", "close": "xmark", "wrench": "wrench",
    "zap": "bolt", "brain": "brain", "device": "iphone", "image": "photo"
  ]

  var body: some View {
    Group {
      if let mark = Self.marks[icon] {
        NessieBrandMark(mark, points: 14, tint: look[ink])
      } else {
        T3Symbol(Self.symbols[icon] ?? "wrench", 14, .medium).foregroundStyle(look[ink])
      }
    }
    .frame(width: 21, height: 21).accessibilityHidden(true)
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
    T3Symbol(sideways ? "chevron.right" : "chevron.down", size).foregroundStyle(look[.muted])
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
