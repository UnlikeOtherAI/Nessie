import SwiftUI

public enum NessieRichTextCommand: String, CaseIterable {
  case bold, italic, heading2, heading3, bulletList, numberedList, quote, inlineCode, codeBlock, link

  /// The headings are written out: H2, H3.
  fileprivate var icon: NessieIconName? {
    switch self {
    case .bold: .bold
    case .italic: .italic
    case .heading2, .heading3: nil
    case .bulletList: .list
    case .numberedList: .numberedList
    case .quote: .quote
    case .inlineCode: .code
    case .codeBlock: .codeBlock
    case .link: .link
    }
  }

  var key: String {
    switch self {
    case .heading2: "h2"
    case .heading3: "h3"
    default: rawValue
    }
  }
}

public struct NessieRichTextLabels {
  let command: (NessieRichTextCommand) -> String
  let linkURL: String
  let save: String
  let format: String
  let attach: String

  /// `format` and `attach` name the two buttons of `NessieRichTextBar`; `save` finishes a link.
  public init(
    command: @escaping (NessieRichTextCommand) -> String, linkURL: String, save: String, format: String,
    attach: String
  ) {
    self.command = command
    self.linkURL = linkURL
    self.save = save
    self.format = format
    self.attach = attach
  }
}

public enum NessieRichTextStyle: Sendable {
  /// A labelled field in a form, with its formatting row above it.
  case field
  /// The body of a letter or a document: no label, no frame and no row. The screen shows a
  /// `NessieRichTextBar` above the keyboard while the text is edited.
  case page
}

/// Edits the stored email Markdown using the native text selection. It is as tall as what is written:
/// the screen around it scrolls, never the text inside it.
public struct NessieRichTextEditor: View {
  @StateObject private var own = NessieRichTextState()
  @Binding private var words: String
  private let title: String
  private let labels: NessieRichTextLabels
  private let style: NessieRichTextStyle
  private let shared: NessieRichTextState?

  /// Pass the `state` that the screen's `NessieRichTextBar` uses. A field formats itself and needs none.
  public init(
    _ title: String, text: Binding<String>, labels: NessieRichTextLabels, style: NessieRichTextStyle = .field,
    state: NessieRichTextState? = nil
  ) {
    self.title = title
    self._words = text
    self.labels = labels
    self.style = style
    self.shared = state
  }

  public var body: some View {
    let state = shared ?? own
    Group {
      switch style {
      case .field:
        NessieFormField(title) {
          ScrollView(.horizontal, showsIndicators: false) { RichTextCommands(state: state, labels: labels) }
          RichTextField(words: $words, state: state, title: title)
        }
      case .page:
        RichTextView(words: $words, editor: state, title: title, minHeight: NessieSize.controlRegular * 2)
          .frame(maxWidth: .infinity, alignment: .leading)
          .overlay(alignment: .topLeading) {
            if words.isEmpty {
              Text(title).nessieText(.body, .inkSubtle).allowsHitTesting(false).accessibilityHidden(true)
            }
          }
      }
    }
    .modifier(RichTextLinkSheet(state: state, labels: labels))
    // The keyboard and the bar take their room after the caret is placed.
    .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
      state.revealCaret()
    }
  }
}

private struct RichTextField: View {
  @Binding var words: String
  @ObservedObject var state: NessieRichTextState
  let title: String

  var body: some View {
    RichTextView(words: $words, editor: state, title: title, minHeight: NessieSize.controlRegular * 3)
      .padding(.vertical, NessieSpace.s12)
      .modifier(NessieFieldChrome(focused: state.isFocused, hasError: false))
  }
}

/// The formatting buttons themselves, for the row of a field and for the bar of a page.
private struct RichTextCommands: View {
  @Environment(\.nessiePalette) private var palette
  @ObservedObject var state: NessieRichTextState
  let labels: NessieRichTextLabels

  var body: some View {
    HStack(spacing: NessieSpace.s0) {
      ForEach(NessieRichTextCommand.allCases, id: \.self) { command in
        let active = state.pending == command.key
        Button { state.choose(command) } label: {
          Group {
            if let icon = command.icon {
              NessieIcon(icon)
            } else {
              Text(command.key.uppercased()).nessieText(.bodyStrong)
            }
          }
          .foregroundStyle(active ? palette.link : palette.ink)
          .frame(width: NessieSize.controlCompact, height: NessieSize.controlCompact)
          .background(active ? palette.accentSoft : .clear, in: Circle())
          .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
          .contentShape(Rectangle())
        }
        .buttonStyle(.nessieFade)
        .accessibilityLabel(labels.command(command))
        .accessibilityAddTraits(active ? .isSelected : [])
      }
    }
  }
}

private struct RichTextLinkSheet: ViewModifier {
  @ObservedObject var state: NessieRichTextState
  let labels: NessieRichTextLabels

  func body(content: Content) -> some View {
    content.nessieSheet(
      labels.command(.link), isPresented: $state.linking,
      confirm: NessieSheetAction(labels.save, disabled: !state.allowed(state.href), action: state.applyLink)
    ) {
      NessieTextField(labels.linkURL, text: $state.href)
        .keyboardType(.URL)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .nessiePageMargin()
    }
  }
}

/// The tools of a page being written, on a pill above the keyboard: formatting, and what can be
/// attached. Pin it with `safeAreaInset(edge: .bottom)` and only while the editor's state `isFocused`.
public struct NessieRichTextBar: View {
  @Environment(\.nessiePalette) private var palette
  @State private var showsCommands: Bool
  private let state: NessieRichTextState
  private let labels: NessieRichTextLabels
  private let attachments: [NessieMenuItem]

  /// `showsCommands` opens the bar with the formatting buttons out. With no `attachments` there is no paperclip.
  public init(
    _ state: NessieRichTextState, labels: NessieRichTextLabels, attachments: [NessieMenuItem] = [],
    showsCommands: Bool = false
  ) {
    self.state = state
    self.labels = labels
    self.attachments = attachments
    self._showsCommands = State(initialValue: showsCommands)
  }

  public var body: some View {
    HStack(spacing: NessieSpace.s4) {
      NessieIconButton(.textFormat, label: labels.format, variant: showsCommands ? .tinted : .plain) {
        showsCommands.toggle()
      }
      .accessibilityAddTraits(showsCommands ? .isSelected : [])
      if showsCommands {
        ScrollView(.horizontal, showsIndicators: false) { RichTextCommands(state: state, labels: labels) }
          .frame(height: NessieSize.touchTarget)
          .transition(.opacity)
      }
      if !attachments.isEmpty {
        NessieMenu(items: attachments) {
          NessieIcon(.attachment, size: .lg)
            .foregroundStyle(palette.ink)
            .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(labels.attach)
      }
    }
    .padding(.horizontal, NessieSpace.s8)
    .background(palette.surfaceRaised, in: Capsule())
    .background(palette.surface, in: Capsule())
    .clipShape(Capsule())
    .overlay { Capsule().strokeBorder(palette.border, lineWidth: NessieSize.borderWidth) }
    .nessieElevation(.floating)
    .frame(maxWidth: NessieSize.readableWidth, alignment: .trailing)
    .frame(maxWidth: .infinity)
    .padding(.horizontal, NessieSpace.s16)
    .padding(.vertical, NessieSpace.s8)
    .nessieAnimation(NessieMotion.fast, value: showsCommands)
  }
}
