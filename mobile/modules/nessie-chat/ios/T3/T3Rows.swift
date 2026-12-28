import SwiftUI

/// One line of a session. There is one view for each kind of row T3's rules name. It is drawn again only when the
/// row itself changed, so that a reply that grows does not read every message near it again.
struct T3RowView: View, Equatable {
  @Environment(\.t3Look) private var look
  let row: T3Row
  let labels: T3Labels
  let model: T3SessionModel
  let openThread: (String) -> Void

  nonisolated static func == (left: T3RowView, right: T3RowView) -> Bool {
    left.row == right.row && left.labels == right.labels && left.model === right.model
  }

  var body: some View {
    switch row.kind {
    case "user": T3UserMessage(row: row, labels: labels, model: model)
    case "agent": T3AgentMessage(row: row, labels: labels, model: model, openThread: openThread)
    case "assistant": T3Reply(row: row, labels: labels)
    case "fold": T3Fold(row: row, model: model)
    case "tools": T3ToolGroup(row: row, model: model)
    case "list": T3WorkList(row: row, model: model, openThread: openThread)
    case "work": T3WorkRow(row: row, model: model)
    case "plan":
      VStack(alignment: .leading, spacing: 8) {
        Text(devText("t3Session.items.plan")).t3Text(.small, .medium, .muted)
        T3Markdown(text: row.text ?? "", files: row.paths)
      }
      .padding(14).background(look[.card], in: .rect(cornerRadius: 16))
      .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(look[.border], lineWidth: 1) }
      .padding(.vertical, 8)
    case "divider": T3Divider(row: row)
    case "thinking":
      HStack(spacing: 5.25) {
        T3RowSymbol(icon: "brain")
        Text(row.label ?? "").t3Text(.label, .regular, .muted)
      }
      .padding(.horizontal, 1.75).modifier(T3Shimmer(live: true))
      .frame(maxWidth: .infinity, minHeight: 28, alignment: .leading)
    default: EmptyView()
    }
  }
}

/// A person's words: a grey bubble at the right, with the time and a copy button under the last of them.
private struct T3UserMessage: View {
  @Environment(\.t3Look) private var look
  let row: T3Row
  let labels: T3Labels
  let model: T3SessionModel

  private var whole: Bool { model.unfolded.contains(row.id) }
  /// T3 folds a message that would fill most of the screen.
  private var folds: Bool { model.long.contains(row.id) }

  var body: some View {
    VStack(alignment: .trailing, spacing: 0) {
      if let above = row.above {
        Text(above).t3Text(.tiny, .medium, .muted).padding(.bottom, 4)
      }
      bubble
      if let note = row.note { Text(note).t3Text(.small, .regular, .muted).padding(.top, 4) }
      if row.grouped != true { meta }
    }
    .frame(maxWidth: .infinity, alignment: .trailing)
    .padding(.top, row.above == nil ? 0 : 8).padding(.bottom, row.grouped == true ? 4 : 8)
  }

  private var bubble: some View {
    VStack(alignment: .trailing, spacing: 0) {
      ForEach(row.files ?? [], id: \.self) { file in
        HStack(spacing: 6) {
          T3Symbol("doc", 13)
          Text(file).font(look.font(.label, .medium)).lineLimit(1).truncationMode(.middle)
        }
        .foregroundStyle(look[.bubbleMuted]).frame(maxWidth: .infinity, alignment: .leading).padding(.bottom, 6)
      }
      if row.text?.isEmpty == false {
        T3Markdown(text: row.text ?? "", files: row.paths, ink: .bubbleInk)
          .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { height in
            if height >= 352 * look.scale, !folds { model.long.insert(row.id) }
          }
          .fixedSize(horizontal: false, vertical: true)
          .frame(maxHeight: folds && !whole ? 176 * look.scale : nil, alignment: .top)
          .clipped()
          .mask {
            VStack(spacing: 0) {
              Color.black
              if folds && !whole {
                LinearGradient(colors: [.black, .clear], startPoint: .top, endPoint: .bottom).frame(height: 28)
              }
            }
          }
        if folds {
          Button { model.unfold(row.id) } label: {
            Text(whole ? labels.less : labels.more).t3Text(.small, .medium, .bubbleMuted)
              .frame(minHeight: 44).contentShape(Rectangle())
          }.buttonStyle(.nessieFade).padding(.bottom, -10)
        }
      }
    }
    .padding(.horizontal, 14).padding(.vertical, 10)
    .background(look[.bubble], in: .rect(cornerRadius: 20))
    .modifier(T3BubbleWidth())
  }

  private var meta: some View {
    HStack(spacing: 6) {
      if let problem = row.problem { Text(problem).t3Text(.small, .medium, .danger) }
      if let badge = row.badge { Text(badge).t3Text(.small, .medium, .muted) }
      if let at = row.at, !at.isEmpty { Text(T3Time.clock(at)).t3Text(.small, .medium, .muted).monospacedDigit() }
      T3CopyButton(text: row.text ?? "", labels: labels)
    }
    .padding(.top, 2)
  }
}

/// A bubble is as wide as its words, and never wider than 85% of the conversation.
private struct T3BubbleWidth: ViewModifier {
  func body(content: Content) -> some View {
    T3Fraction(of: 0.85) { content }
  }
}

private struct T3Fraction: Layout {
  let of: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    guard let view = subviews.first else { return .zero }
    let limit = (proposal.width ?? .infinity) * of
    let ideal = view.sizeThatFits(.unspecified)
    let width = min(ideal.width, limit)
    let height = view.sizeThatFits(ProposedViewSize(width: width, height: nil)).height
    return CGSize(width: width, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    subviews.first?.place(at: bounds.origin, proposal: ProposedViewSize(bounds.size))
  }
}

/// The reply that ends a turn has a footer: copy, share, read aloud and when it was finished.
private struct T3Reply: View {
  @Environment(\.t3Look) private var look
  let row: T3Row
  let labels: T3Labels

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      T3Markdown(text: row.text ?? "", files: row.paths)
      if row.done == true {
        HStack(spacing: 3.5) {
          T3CopyButton(text: row.text ?? "", labels: labels)
          ShareLink(item: row.text ?? "") { T3FooterIcon(symbol: "square.and.arrow.up", width: 24.5) }
            .buttonStyle(.nessieFade).accessibilityLabel(labels.share)
          T3SpeakButton(text: row.text ?? "", labels: labels)
          if let at = row.at, !at.isEmpty {
            Text(T3Time.clock(at)).t3Text(.small, .medium, .muted).monospacedDigit()
          }
        }
      }
    }
    .padding(.horizontal, 4).padding(.bottom, row.done == true ? 20 : 4)
  }
}

struct T3FooterIcon: View {
  @Environment(\.t3Look) private var look
  let symbol: String
  var width: CGFloat = 28
  var body: some View {
    T3Symbol(symbol, 13).foregroundStyle(look[.muted])
      .frame(width: width, height: 28).contentShape(Rectangle())
      .contentTransition(.symbolEffect(.replace))
  }
}

struct T3CopyButton: View {
  let text: String
  let labels: T3Labels
  @State private var copied = false

  var body: some View {
    if !text.isEmpty {
      Button {
        UIPasteboard.general.string = text
        copied = true
        Task {
          try? await Task.sleep(for: .milliseconds(1500))
          copied = false
        }
      } label: { T3FooterIcon(symbol: copied ? "checkmark" : "doc.on.doc") }
        .buttonStyle(.nessieFade).accessibilityLabel(copied ? labels.copied : labels.copy)
    }
  }
}

/// Reads a reply aloud with the phone's own voice.
private struct T3SpeakButton: View {
  let text: String
  let labels: T3Labels
  @State private var speaker = T3Speaker.shared

  var body: some View {
    let speaking = speaker.speaking == text
    Button { speaker.toggle(text) } label: { T3FooterIcon(symbol: speaking ? "stop.fill" : "speaker.wave.2") }
      .buttonStyle(.nessieFade).accessibilityLabel(speaking ? labels.quiet : labels.speak)
  }
}

/// Another agent's message, or a scheduled one: closed to one line until it is pressed.
private struct T3AgentMessage: View {
  @Environment(\.t3Look) private var look
  let row: T3Row
  let labels: T3Labels
  let model: T3SessionModel
  let openThread: (String) -> Void

  var body: some View {
    let open = model.unfolded.contains(row.id)
    VStack(alignment: .leading, spacing: 0) {
      Button { model.unfold(row.id) } label: {
        HStack(spacing: 6) {
          T3Symbol(row.scheduled == true ? "calendar.badge.clock" : "bubble.left.and.bubble.right", 14)
            .foregroundStyle(look[.bubbleMuted])
          Text(row.title ?? "").t3Text(.label, .medium, .bubbleMuted).lineLimit(1).layoutPriority(1)
          Text(open ? "" : row.summary ?? "").t3Text(.label, .regular, .bubbleMuted).lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
          T3Chevron(open: open)
        }
        .padding(.horizontal, 14).padding(.vertical, 8).frame(minHeight: 40).contentShape(Rectangle())
      }
      .buttonStyle(.nessieFade)
      if open {
        VStack(alignment: .leading, spacing: 8) {
          T3Markdown(text: row.text ?? "", files: row.paths, ink: .bubbleInk)
          if let thread = row.thread {
            Button { openThread(thread) } label: {
              Text(labels.thread).t3Text(.small, .medium, .link).frame(minHeight: 28).contentShape(Rectangle())
            }.buttonStyle(.nessieFade)
          }
        }.padding(.horizontal, 14).padding(.bottom, 10)
      }
    }
    .background(look[.bubble], in: .rect(cornerRadius: 20))
    .padding(.bottom, 8)
  }
}

/// The app's clock; a day other than today comes with its date.
enum T3Time {
  static func clock(_ raw: String) -> String {
    guard let date = DevTime.date(raw) else { return "" }
    let time = date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: chatLocale()))
    guard !Calendar.current.isDateInToday(date) else { return time }
    return date.formatted(Date.FormatStyle(locale: chatLocale()).month(.defaultDigits).day()) + " " + time
  }
}
