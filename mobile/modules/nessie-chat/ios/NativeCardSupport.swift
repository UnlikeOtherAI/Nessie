import SwiftUI
import UIKit

/// The one frame every interactive card draws in, the same material the display cards use.
struct NativeCardPanel<Content: View>: View {
  private let content: Content
  init(@ViewBuilder content: () -> Content) { self.content = content() }
  var body: some View {
    VStack(alignment: .leading, spacing: 10) { content }
      .padding(12)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
  }
}

/// "Open conversation": the web presenter of the same message, for what a card does not do natively.
struct NativeCardHandoff: View {
  let openInWeb: (() -> Void)?
  var body: some View {
    if let openInWeb {
      NativeCardButton(title: L("Open conversation"), action: openInWeb)
    }
  }
}

/// One button of a card: the lead action is prominent, the rest are bordered.
struct NativeCardButton: View {
  let title: String
  var role: ButtonRole?
  var prominent = false
  var disabled = false
  let action: () -> Void
  var body: some View {
    if prominent {
      Button(title, role: role, action: action).buttonStyle(.borderedProminent).disabled(disabled)
    } else {
      Button(title, role: role, action: action).buttonStyle(.bordered).disabled(disabled)
    }
  }
}

/// A failure line with its way out. The text is the server's own wording or a localized sentence.
struct NativeCardProblem: View {
  @EnvironmentObject private var palette: ChatPalette
  let message: String
  var retry: (() -> Void)?
  var openInWeb: (() -> Void)?
  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(message).font(.caption).foregroundStyle(palette.danger)
        .accessibilityAddTraits(.isStaticText)
      HStack {
        if let retry { NativeCardButton(title: L("Try again"), action: retry) }
        NativeCardHandoff(openInWeb: openInWeb)
      }
    }
  }
}

/// Every address a card may follow, checked before it leaves the card.
enum NativeCardLinks {
  /// A Nessie path as the card schema allows it: one leading slash, no backslash,
  /// no control character and no encoded separator.
  static func appPath(_ raw: String) -> String? {
    guard raw.hasPrefix("/"), !raw.hasPrefix("//"), raw.utf16.count <= 2048, !raw.contains("\\"),
      !raw.unicodeScalars.contains(where: { $0.value < 32 || $0.value == 127 }),
      raw.range(of: #"%2f|%5c"#, options: [.regularExpression, .caseInsensitive]) == nil
    else { return nil }
    return raw
  }

  /// An absolute HTTPS address with a host and no credentials.
  static func external(_ raw: String) -> URL? {
    guard raw.utf16.count <= 4096, let url = URL(string: raw), url.scheme == "https",
      let host = url.host, !host.isEmpty, url.user == nil, url.password == nil
    else { return nil }
    return url
  }

  /// The card id travels in the address so the destination can recover the claimed card.
  static func withCard(_ path: String, card: String) -> String? {
    guard let safe = appPath(path), var parts = URLComponents(string: "https://nessie.invalid" + safe) else {
      return nil
    }
    var items = parts.queryItems ?? []
    items.removeAll { $0.name == "agentCard" }
    items.append(URLQueryItem(name: "agentCard", value: card))
    parts.queryItems = items
    guard parts.host == "nessie.invalid" else { return nil }
    return parts.percentEncodedPath + (parts.percentEncodedQuery.map { "?" + $0 } ?? "")
      + (parts.percentEncodedFragment.map { "#" + $0 } ?? "")
  }

  /// A sign-in the provider owns opens in the system browser, never inside a card or a web view.
  @MainActor static func openSystemBrowser(_ raw: String) async -> Bool {
    guard let url = external(raw) else { return false }
    return await UIApplication.shared.open(url, options: [:])
  }
}

extension ChatValue {
  /// The wire form of a card value, for request bodies.
  var wire: Any {
    switch self {
    case .object(let fields): return fields.mapValues(\.wire)
    case .array(let items): return items.map(\.wire)
    case .string(let text): return text
    case .number(let number): return number
    case .flag(let flag): return flag
    case .null: return NSNull()
    }
  }
}

/// A short status chip, the way the web card's pill reads.
struct NativeCardStatus: View {
  @EnvironmentObject private var palette: ChatPalette
  let text: String
  var warning = false
  var body: some View {
    Text(text).font(.caption.weight(.semibold))
      .padding(.horizontal, 8).padding(.vertical, 3)
      .foregroundStyle(warning ? palette.warning : palette.textMuted)
      .background((warning ? palette.warning : palette.textMuted).opacity(0.14), in: Capsule())
  }
}
