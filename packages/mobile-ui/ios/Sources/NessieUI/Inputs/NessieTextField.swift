import SwiftUI

/// The frame every field shares: surface, border, and the focus and error states.
struct NessieFieldChrome: ViewModifier {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  @Environment(\.isEnabled) private var isEnabled
  let focused: Bool
  let hasError: Bool
  var minHeight = NessieSize.controlRegular

  func body(content: Content) -> some View {
    let strong = focused || hasError
    let edge = look.isOpen ? Color.clear : palette.border
    let stroke = hasError ? palette.danger : (focused ? palette.accent : edge)
    let shape = RoundedRectangle.nessie(look.controlRadius)
    content
      .padding(.horizontal, NessieSpace.s12)
      .frame(minHeight: minHeight)
      .background(look.isOpen ? palette.surfaceRaised : palette.surface, in: shape)
      .overlay { shape.strokeBorder(stroke, lineWidth: strong ? NessieSpace.s2 : NessieSize.borderWidth) }
      .overlay {
        if focused {
          RoundedRectangle.nessie(look.controlRadius + NessieSize.focusRing)
            .stroke(hasError ? palette.dangerSoft : palette.accentSoft, lineWidth: NessieSize.focusRing)
            .padding(-NessieSize.focusRing / 2)
        }
      }
      .opacity(isEnabled ? 1 : NessieOpacity.disabled)
  }
}

/// A field that is switched off, for example while its text is being saved, also stops being the one in use.
/// The system closes the keyboard and gives the focus back once the field is on again: it would have its focus ring
/// and cursor, and a tap would not open the keyboard. It does so after the change, so the field lets go after that.
struct NessieFieldLeavesWhenDisabled: ViewModifier {
  @Environment(\.isEnabled) private var isEnabled
  let leave: () -> Void

  func body(content: Content) -> some View {
    content.onChange(of: isEnabled) { DispatchQueue.main.async(execute: leave) }
  }
}

/// A label above a control, with help below it or the error that replaces the help.
/// Every labelled control in a form sits in one of these.
public struct NessieFormField<Content: View>: View {
  @Environment(\.nessieStrings) private var strings
  private let label: String
  private let isRequired: Bool
  private let help: String?
  private let error: String?
  private let content: Content

  public init(
    _ label: String, isRequired: Bool = false, help: String? = nil, error: String? = nil,
    @ViewBuilder content: () -> Content
  ) {
    self.label = label
    self.isRequired = isRequired
    self.help = help
    self.error = error
    self.content = content()
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s6) {
      HStack(spacing: NessieSpace.s4) {
        Text(label).nessieText(.footnote, .inkMuted)
        if isRequired {
          Text(verbatim: "*").nessieText(.footnote, .dangerText).accessibilityLabel(strings.required)
        }
      }
      content
      if let error, !error.isEmpty {
        HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s4) {
          NessieIcon(.error, size: .sm)
          Text(error)
        }
        .nessieText(.footnote, .dangerText)
      } else if let help, !help.isEmpty {
        Text(help).nessieText(.footnote, .inkSubtle)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .nessieSectionInset()
  }
}

/// One line of text. `isSecure` hides what is typed and adds a show/hide button.
/// Keyboard and content type are set on it with the usual SwiftUI modifiers.
public struct NessieTextField: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  @FocusState private var typingIn: Part?
  @State private var revealed = false
  @Binding private var text: String
  private let placeholder: String
  private let icon: NessieIconName?
  private let isSecure: Bool
  private let hasError: Bool
  private enum Part { case hidden, shown }
  private var focused: Bool { typingIn != nil }

  public init(
    _ placeholder: String, text: Binding<String>, icon: NessieIconName? = nil, isSecure: Bool = false,
    hasError: Bool = false
  ) {
    self.placeholder = placeholder
    self._text = text
    self.icon = icon
    self.isSecure = isSecure
    self.hasError = hasError
  }

  public var body: some View {
    HStack(spacing: NessieSpace.s8) {
      if let icon { NessieIcon(icon, role: .inkSubtle) }
      Group { if isSecure { secret } else { line($text).focused($typingIn, equals: .shown) } }
        .nessieText(.body, .ink)
      if isSecure {
        Button(action: toggleReveal) { NessieIcon(revealed ? .eyeOff : .eye, role: .inkSubtle) }
          .buttonStyle(.nessieFade)
          .accessibilityLabel(revealed ? strings.hide : strings.show)
      } else if focused && !text.isEmpty {
        Button { text = "" } label: { NessieIcon(.closeCircle, role: .inkSubtle) }
          .buttonStyle(.nessieFade)
          .accessibilityLabel(strings.clear)
      }
    }
    .modifier(NessieFieldChrome(focused: focused, hasError: hasError))
    .modifier(NessieFieldLeavesWhenDisabled { typingIn = nil })
    .nessieSectionInset()
  }

  private func line(_ text: Binding<String>) -> some View {
    TextField(placeholder, text: text, prompt: .placeholder(placeholder, palette))
  }

  /// The system has one field that hides what is typed and another that shows it. Both stay in place, and only the
  /// one in use holds the text: taking away a field in the middle of typing closes the keyboard and loses the place
  /// in a long page.
  private var secret: some View {
    ZStack {
      SecureField(
        placeholder, text: revealed ? .constant("") : $text, prompt: .placeholder(placeholder, palette)
      )
      .focused($typingIn, equals: .hidden)
      .modifier(NessieFieldInUse(isInUse: !revealed))
      line(revealed ? $text : .constant(""))
        .focused($typingIn, equals: .shown)
        .modifier(NessieFieldInUse(isInUse: revealed))
    }
  }

  private func toggleReveal() {
    revealed.toggle()
    if focused { typingIn = revealed ? .shown : .hidden }
  }
}

/// Of two fields in the same place, the one that is not in use is neither seen, touched nor read out.
private struct NessieFieldInUse: ViewModifier {
  let isInUse: Bool

  func body(content: Content) -> some View {
    content.opacity(isInUse ? 1 : 0).allowsHitTesting(isInUse).accessibilityHidden(!isInUse)
  }
}

extension Text {
  /// What an empty field suggests. Quieter than what a person has typed: left to itself, SwiftUI draws it in
  /// the colour of the typed text.
  static func placeholder(_ words: String, _ palette: NessiePalette) -> Text {
    Text(words).foregroundColor(palette.inkSubtle)
  }
}

/// Several lines of text that grow with what is written, between a least and a most number of lines.
public struct NessieTextArea: View {
  @Environment(\.nessiePalette) private var palette
  @FocusState private var focused: Bool
  @Binding private var text: String
  private let placeholder: String
  private let minLines: Int
  private let maxLines: Int
  private let hasError: Bool

  public init(
    _ placeholder: String, text: Binding<String>, minLines: Int = 3, maxLines: Int = 8, hasError: Bool = false
  ) {
    self.placeholder = placeholder
    self._text = text
    self.minLines = minLines
    self.maxLines = maxLines
    self.hasError = hasError
  }

  public var body: some View {
    TextField(placeholder, text: $text, prompt: .placeholder(placeholder, palette), axis: .vertical)
      .lineLimit(minLines...max(minLines, maxLines))
      .focused($focused)
      .nessieText(.body, .ink)
      .padding(.vertical, NessieSpace.s12)
      .modifier(NessieFieldChrome(focused: focused, hasError: hasError))
      .modifier(NessieFieldLeavesWhenDisabled { focused = false })
      .nessieSectionInset()
  }
}

/// One line of a letter's heading, or of any page that is edited in place: a muted label, then the
/// value, over a rule. It has no box and runs to the edges of the page.
public struct NessieInlineField<Content: View>: View {
  @FocusState private var focused: Bool
  @State private var wantsEnd = false
  private let label: String
  private let text: Binding<String>?
  private let onFocusChange: (Bool) -> Void
  private let content: Content

  /// `content` is what stands after the label when it is not text to type: a fact, or a menu.
  public init(_ label: String, @ViewBuilder content: () -> Content) {
    self.label = label
    self.text = nil
    self.onFocusChange = { _ in }
    self.content = content()
  }

  /// Return leaves the field and pasted line breaks become spaces, so the value is always one line.
  private func line(_ text: Binding<String>) -> Binding<String> {
    Binding(
      get: { text.wrappedValue },
      set: { value in
        let lines = value.components(separatedBy: .newlines)
        if lines.count > 1 && lines.joined() == text.wrappedValue {
          focused = false
        } else {
          text.wrappedValue = lines.joined(separator: " ")
        }
      })
  }

  public var body: some View {
    VStack(spacing: NessieSpace.s0) {
      // An empty text field has no baseline to stand on.
      HStack(alignment: text == nil ? .firstTextBaseline : .top, spacing: NessieSpace.s8) {
        Text(label).nessieText(.body, .inkMuted).lineLimit(1).accessibilityHidden(text != nil)
          .allowsHitTesting(false)
        if let text {
          TextField("", text: line(text), axis: .vertical)
            .focused($focused)
            .nessieText(.body, .ink)
            .accessibilityLabel(label)
        } else {
          content
        }
      }
      .padding(.vertical, NessieSpace.s12)
      .frame(maxWidth: .infinity, minHeight: NessieSize.controlRegular, alignment: .leading)
      // Behind the text, which places the caret itself where it is tapped.
      .background {
        if text != nil {
          Color.clear.contentShape(Rectangle()).onTapGesture { (wantsEnd, focused) = (!focused, true) }
        }
      }
      NessieDivider()
    }
    .padding(.horizontal, NessieSpace.s16)
    .onReceive(NotificationCenter.default.publisher(for: UITextView.textDidBeginEditingNotification)) { note in
      guard wantsEnd, let view = note.object as? UITextView else { return }
      wantsEnd = false
      view.selectedRange = NSRange(location: view.textStorage.length, length: 0)
    }
    .onChange(of: focused) { _, isFocused in onFocusChange(isFocused) }
  }
}

extension NessieInlineField where Content == EmptyView {
  /// The line with text to type. Long text wraps and the line grows. Keyboard and content type are set
  /// on it with the usual SwiftUI modifiers.
  public init(_ label: String, text: Binding<String>, onFocusChange: @escaping (Bool) -> Void = { _ in }) {
    self.label = label
    self.text = text
    self.onFocusChange = onFocusChange
    self.content = EmptyView()
  }
}

/// The search field above a list. It filters as the person types; the list below shows the result.
public struct NessieSearchField: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieLook) private var look
  @Environment(\.nessieStrings) private var strings
  @Binding private var text: String
  private let placeholder: String?
  private let onSubmit: () -> Void

  /// With no placeholder it says “Search” in the host's language.
  public init(text: Binding<String>, placeholder: String? = nil, onSubmit: @escaping () -> Void = {}) {
    self._text = text
    self.placeholder = placeholder
    self.onSubmit = onSubmit
  }

  public var body: some View {
    HStack(spacing: NessieSpace.s8) {
      NessieIcon(.search, role: .inkSubtle)
      let hint = placeholder ?? strings.search
      TextField(hint, text: $text, prompt: .placeholder(hint, palette))
        .nessieText(.body, .ink)
        .submitLabel(.search)
        .autocorrectionDisabled()
        .onSubmit(onSubmit)
      if !text.isEmpty {
        Button { text = "" } label: { NessieIcon(.closeCircle, role: .inkSubtle) }
          .buttonStyle(.nessieFade)
          .accessibilityLabel(strings.clear)
      }
    }
    .padding(.horizontal, NessieSpace.s12)
    .frame(minHeight: look.isOpen ? NessieSize.controlRegular : NessieSize.controlCompact)
    .background(palette.surfaceRaised, in: RoundedRectangle.nessie(look.controlRadius))
    .nessieSectionInset()
  }
}
