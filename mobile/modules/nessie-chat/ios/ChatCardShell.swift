import SwiftUI

/// The surface every native conversation card sits on. It follows the work surface's palette, fills a
/// phone's column and stops at a readable width on an iPad.
struct ChatCardShell<Content: View>: View {
  @EnvironmentObject private var palette: ChatPalette
  private let content: Content

  init(@ViewBuilder _ content: () -> Content) { self.content = content() }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) { content }
      .padding(12)
      .frame(maxWidth: 560, alignment: .leading)
      .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12))
      .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.divider, lineWidth: 1))
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}

enum ChatCardTone { case neutral, accent, success, warning, danger }

struct ChatCardPill: View {
  @EnvironmentObject private var palette: ChatPalette
  let text: String
  var tone: ChatCardTone = .neutral

  private var color: Color {
    switch tone {
    case .neutral: return palette.textMuted
    case .accent, .success: return palette.contentAccent
    case .warning: return palette.warning
    case .danger: return palette.danger
    }
  }

  var body: some View {
    Text(text).font(.caption.weight(.semibold)).foregroundStyle(color)
      .padding(.horizontal, 8).padding(.vertical, 3)
      .background(color.opacity(0.14), in: Capsule())
      .fixedSize(horizontal: false, vertical: true)
  }
}

/// A title with an optional status beside it. A narrow column or a large text size stacks the two.
struct ChatCardHeader: View {
  @EnvironmentObject private var palette: ChatPalette
  var eyebrow: String?
  let title: String
  var pill: String?
  var tone: ChatCardTone = .neutral

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      if let eyebrow, !eyebrow.isEmpty {
        Text(eyebrow).font(.caption.weight(.semibold)).foregroundStyle(palette.textMuted)
      }
      ViewThatFits(in: .horizontal) {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          titleText
          Spacer(minLength: 8)
          if let pill { ChatCardPill(text: pill, tone: tone) }
        }
        VStack(alignment: .leading, spacing: 4) {
          titleText
          if let pill { ChatCardPill(text: pill, tone: tone) }
        }
      }
    }.accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
  }

  private var titleText: some View {
    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(palette.text)
      .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
  }
}

/// A whole-row doorway: a label, an optional detail line and a chevron.
struct ChatCardDoorway: View {
  @EnvironmentObject private var palette: ChatPalette
  let title: String
  var detail: String?
  var symbol: String?
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 8) {
        if let symbol { Image(systemName: symbol).foregroundStyle(palette.textMuted) }
        VStack(alignment: .leading, spacing: 2) {
          Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(palette.text)
            .multilineTextAlignment(.leading)
          if let detail, !detail.isEmpty {
            Text(detail).font(.caption).foregroundStyle(palette.textMuted).multilineTextAlignment(.leading)
          }
        }
        Spacer(minLength: 4)
        Image(systemName: "chevron.forward").font(.caption.weight(.semibold))
          .foregroundStyle(palette.textMuted).accessibilityHidden(true)
      }.padding(.vertical, 4).frame(minHeight: 44).contentShape(Rectangle())
    }.buttonStyle(.plain)
  }
}

/// A small text button in the card's link colour.
struct ChatCardLink: View {
  @EnvironmentObject private var palette: ChatPalette
  let title: String
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(palette.link)
        .frame(minHeight: 44, alignment: .leading).contentShape(Rectangle())
    }.buttonStyle(.plain)
  }
}

/// The viewer may no longer see what is on screen. Any other failure leaves it there.
func chatAccessLost(_ error: Error) -> Bool {
  [403, 404, 410].contains((error as? ChatFailure)?.status ?? 0)
}

/// Reads one resource the viewer may see and draws it. The resource is never copied into the message,
/// so a card follows what is true now; a card that cannot be read shows the message's own words.
struct ChatCardResource<Content: View>: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let path: String
  /// The message's own text, shown in place of a card that cannot load.
  let twin: String
  /// How long to wait before asking again, or nil once the resource has settled.
  let refresh: (ChatValue) -> TimeInterval?
  /// Moved by an event that says the resource changed; the old value stays up while it is read again.
  let revision: Int
  let content: (ChatValue) -> Content
  @State private var value: ChatValue = .null
  @State private var failed = false
  @State private var attempt = 0

  init(
    api: ChatAPI, path: String, twin: String = "",
    refresh: @escaping (ChatValue) -> TimeInterval? = { _ in nil }, revision: Int = 0,
    @ViewBuilder content: @escaping (ChatValue) -> Content
  ) {
    self.api = api
    self.path = path
    self.twin = twin
    self.refresh = refresh
    self.revision = revision
    self.content = content
  }

  var body: some View {
    Group {
      if value != .null {
        content(value)
      } else if failed {
        ChatCardShell {
          if !twin.isEmpty { ChatMarkdown(text: twin) }
          Text(L("Could not load this card.")).font(.caption).foregroundStyle(palette.textMuted)
          ChatCardLink(title: L("Try again")) { attempt += 1 }
        }
      } else {
        ChatCardShell { ProgressView().frame(maxWidth: .infinity) }
          .accessibilityLabel(L("Loading"))
      }
    }.task(id: [path, String(attempt), String(revision)]) { await watch() }
  }

  @MainActor private func watch() async {
    failed = false
    while !Task.isCancelled {
      do {
        let next = try await api.get(path, forceNetwork: attempt > 0 || value != .null)
        guard next != .null else { throw ChatFailure(message: L("Could not load this card.")) }
        value = next
        failed = false
      } catch {
        if Task.isCancelled { return }
        if chatAccessLost(error) { value = .null }
        if value == .null {
          failed = true
          return
        }
      }
      guard let delay = refresh(value) else { return }
      try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
    }
  }
}
