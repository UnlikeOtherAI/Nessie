import SwiftUI

/// One reaction under a message: the emoji, how many people chose it, and whether the reader did.
public struct NessieReaction: Identifiable, Equatable, Sendable {
  public let emoji: String
  public let count: Int
  public let isMine: Bool
  public var id: String { emoji }

  public init(_ emoji: String, count: Int, isMine: Bool = false) {
    self.emoji = emoji
    self.count = count
    self.isMine = isMine
  }
}

/// A reaction and its count. Tapping adds or takes back the reader’s own.
public struct NessieReactionChip: View {
  @Environment(\.nessiePalette) private var palette
  private let reaction: NessieReaction
  private let action: () -> Void

  public init(_ reaction: NessieReaction, action: @escaping () -> Void) {
    self.reaction = reaction
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      HStack(spacing: NessieSpace.s4) {
        Text(reaction.emoji).nessieText(.label)
        Text(String(reaction.count))
          .nessieText(.captionStrong, reaction.isMine ? .link : .inkMuted)
          .monospacedDigit()
      }
      .padding(.horizontal, NessieSpace.s8)
      .frame(minHeight: NessieSize.avatarSm)
      .background(reaction.isMine ? palette.accentSoft : palette.surfaceRaised, in: Capsule())
      .overlay {
        if reaction.isMine { Capsule().strokeBorder(palette.link, lineWidth: NessieSize.borderWidth) }
      }
      .frame(minHeight: NessieSize.controlCompact)
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .accessibilityLabel("\(reaction.emoji) \(reaction.count)")
    .accessibilityAddTraits(reaction.isMine ? [.isSelected] : [])
  }
}

/// Where a message stands on its way out.
public enum NessieMessageState: Equatable, Sendable {
  case sent
  case sending
  /// The sentence to show, with a way to send it again.
  case failed(String)
}

/// One message of a conversation: who said it, when, and what. The body is the caller’s, so a
/// feature can put prose, a card or media in it; everything around the body is the same everywhere.
public struct NessieMessageRow<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  private let author: String
  private let time: String
  private let avatar: NessieAvatar
  private let tag: String?
  private let note: String?
  private let state: NessieMessageState
  private let isHighlighted: Bool
  private let reactions: [NessieReaction]
  private let menu: [[NessieMenuItem]]
  private let onReact: (NessieReaction) -> Void
  private let onRetry: (() -> Void)?
  private let content: Content

  /// `tag` marks the kind of author (“Agent”); `note` follows the time (“edited”). Both arrive translated.
  public init(
    author: String, time: String, avatar: NessieAvatar, tag: String? = nil, note: String? = nil,
    state: NessieMessageState = .sent, isHighlighted: Bool = false, reactions: [NessieReaction] = [],
    menu: [[NessieMenuItem]] = [], onReact: @escaping (NessieReaction) -> Void = { _ in },
    onRetry: (() -> Void)? = nil, @ViewBuilder content: () -> Content
  ) {
    self.author = author
    self.time = time
    self.avatar = avatar
    self.tag = tag
    self.note = note
    self.state = state
    self.isHighlighted = isHighlighted
    self.reactions = reactions
    self.menu = menu
    self.onReact = onReact
    self.onRetry = onRetry
    self.content = content()
  }

  private var header: some View {
    HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s6) {
      Text(author).nessieText(.labelStrong, .ink).lineLimit(1)
      if let tag, !tag.isEmpty { NessiePill(tag, outlined: true) }
      Text(time).nessieText(.caption, .inkSubtle).lineLimit(1)
      if let note, !note.isEmpty { Text(note).nessieText(.caption, .inkSubtle).lineLimit(1) }
      Spacer(minLength: NessieSpace.s0)
    }
  }

  @ViewBuilder private var footer: some View {
    if case .failed(let message) = state {
      HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s8) {
        Text(message).nessieText(.caption, .dangerText)
        if let onRetry { NessieLink(strings.retry, action: onRetry) }
      }
    }
    if !reactions.isEmpty {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: NessieSpace.s6) {
          ForEach(reactions) { reaction in NessieReactionChip(reaction) { onReact(reaction) } }
        }
      }
    }
  }

  public var body: some View {
    HStack(alignment: .top, spacing: NessieSpace.s12) {
      avatar
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        header
        content.frame(maxWidth: .infinity, alignment: .leading)
        footer
      }
      if !menu.isEmpty { NessieMoreButton(sections: menu) }
    }
    .padding(.horizontal, NessieSpace.s16)
    .padding(.vertical, NessieSpace.s8)
    .background(isHighlighted ? palette.accentSoft : Color.clear)
    .opacity(state == .sending ? NessieOpacity.disabled : 1)
    .nessieAnimation(value: isHighlighted)
  }
}

extension NessieMessageRow where Content == Text {
  /// A message whose body is plain text.
  public init(
    author: String, time: String, avatar: NessieAvatar, text: String, tag: String? = nil,
    note: String? = nil, state: NessieMessageState = .sent, isHighlighted: Bool = false,
    reactions: [NessieReaction] = [], menu: [[NessieMenuItem]] = [],
    onReact: @escaping (NessieReaction) -> Void = { _ in }, onRetry: (() -> Void)? = nil
  ) {
    self.init(
      author: author, time: time, avatar: avatar, tag: tag, note: note, state: state,
      isHighlighted: isHighlighted, reactions: reactions, menu: menu, onReact: onReact, onRetry: onRetry
    ) {
      Text(text).font(NessieTextStyle.body.font)
    }
  }
}

public enum NessieTranscriptMark: Sendable {
  /// The start of a day.
  case day
  /// Where the reader left off.
  case unread
}

/// A rule across a conversation with a few words on it: “Today”, “New messages”.
public struct NessieTranscriptDivider: View {
  @Environment(\.nessiePalette) private var palette
  private let label: String
  private let mark: NessieTranscriptMark

  public init(_ label: String, mark: NessieTranscriptMark = .day) {
    self.label = label
    self.mark = mark
  }

  public var body: some View {
    let line = mark == .unread ? palette.link : palette.divider
    HStack(spacing: NessieSpace.s8) {
      Rectangle().fill(line).frame(height: NessieSize.borderWidth)
      Text(label).nessieText(.captionStrong, mark == .unread ? .link : .inkSubtle).fixedSize()
      Rectangle().fill(line).frame(height: NessieSize.borderWidth)
    }
    .padding(.horizontal, NessieSpace.s16)
    .padding(.vertical, NessieSpace.s8)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }
}

/// The line under a message that opens its replies: how many, who, and when the last one came.
public struct NessieReplySummary: View {
  private let title: String
  private let detail: String?
  private let unread: Int
  private let names: [String]
  private let action: () -> Void

  /// `title` is the counted phrase (“3 replies”) and `detail` the last-reply time, both translated.
  public init(
    _ title: String, detail: String? = nil, unread: Int = 0, names: [String] = [],
    action: @escaping () -> Void
  ) {
    self.title = title
    self.detail = detail
    self.unread = unread
    self.names = names
    self.action = action
  }

  public var body: some View {
    Button(action: action) {
      HStack(spacing: NessieSpace.s8) {
        if !names.isEmpty { NessieAvatarStack(names: names, size: .xs, limit: 3) }
        Text(title).nessieText(.labelStrong, .link)
        if unread > 0 { NessieBadge(unread, tone: .accent) }
        if let detail, !detail.isEmpty { Text(detail).nessieText(.caption, .inkSubtle).lineLimit(1) }
        Spacer(minLength: NessieSpace.s0)
      }
      .frame(minHeight: NessieSize.controlCompact)
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
  }
}

/// Where a conversation is written: a growing text field with at most one action before it and the
/// send button after it. Attachments, notices and suggestions go in the slot above the field.
/// Pin it with `nessieBottomBar`. While `isBusy`, the draft stays visible and read-only.
public struct NessieComposer<Accessory: View>: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  @Binding private var text: String
  private let placeholder: String
  private let isBusy: Bool
  private let canSend: Bool?
  private let leading: NessieBarAction?
  private let trailing: NessieBarAction?
  private let onSend: () -> Void
  private let accessory: Accessory

  /// `trailing` stands in for Send while there is nothing to send: dictate, record.
  /// `canSend` overrides the rule that there has to be text, for a message that is only a file.
  public init(
    text: Binding<String>, placeholder: String, isBusy: Bool = false, canSend: Bool? = nil,
    leading: NessieBarAction? = nil, trailing: NessieBarAction? = nil, onSend: @escaping () -> Void,
    @ViewBuilder accessory: () -> Accessory
  ) {
    self._text = text
    self.placeholder = placeholder
    self.isBusy = isBusy
    self.canSend = canSend
    self.leading = leading
    self.trailing = trailing
    self.onSend = onSend
    self.accessory = accessory()
  }

  private var sendable: Bool {
    canSend ?? !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  @ViewBuilder private var trailingControl: some View {
    if isBusy {
      ProgressView().accessibilityLabel(Text(verbatim: strings.send))
        .frame(width: NessieSize.touchTarget, height: NessieSize.touchTarget)
    } else if !sendable, let trailing {
      NessieIconButton(trailing.icon, label: trailing.label, action: trailing.action)
        .disabled(trailing.disabled)
    } else {
      NessieIconButton(.send, label: strings.send, variant: .filled, action: onSend).disabled(!sendable)
    }
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s6) {
      accessory
      HStack(alignment: .bottom, spacing: NessieSpace.s4) {
        if let leading {
          NessieIconButton(leading.icon, label: leading.label, action: leading.action)
            .disabled(leading.disabled || isBusy)
        }
        TextField(
          "", text: $text, prompt: Text(placeholder).foregroundColor(palette.inkSubtle), axis: .vertical
        )
        .disabled(isBusy)
        .lineLimit(1...6)
        .font(NessieTextStyle.body.font)
        .foregroundStyle(palette.ink)
        .tint(palette.link)
        .padding(.vertical, NessieSpace.s8)
        .padding(.leading, leading == nil ? NessieSpace.s12 : NessieSpace.s0)
        .frame(minHeight: NessieSize.touchTarget)
        .accessibilityLabel(placeholder)
        trailingControl
      }
      .padding(.horizontal, NessieSpace.s4)
      .background(palette.surfaceRaised, in: RoundedRectangle.nessie(NessieRadius.xxl))
    }
  }
}

extension NessieComposer where Accessory == EmptyView {
  public init(
    text: Binding<String>, placeholder: String, isBusy: Bool = false, canSend: Bool? = nil,
    leading: NessieBarAction? = nil, trailing: NessieBarAction? = nil, onSend: @escaping () -> Void
  ) {
    self.init(
      text: text, placeholder: placeholder, isBusy: isBusy, canSend: canSend, leading: leading,
      trailing: trailing, onSend: onSend
    ) { EmptyView() }
  }
}
