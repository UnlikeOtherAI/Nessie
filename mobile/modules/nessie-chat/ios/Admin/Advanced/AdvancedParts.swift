import NessieUI
import SwiftUI

/// A sentence of the screen, in the quiet colour of an explanation.
struct AdvancedText: View {
  let text: String
  var style: NessieTextStyle = .label
  var role: NessieColorRole = .inkMuted

  init(_ text: String, style: NessieTextStyle = .label, role: NessieColorRole = .inkMuted) {
    self.text = text
    self.style = style
    self.role = role
  }

  var body: some View {
    Text(text).nessieText(style, role).frame(maxWidth: .infinity, alignment: .leading).nessiePageMargin()
  }
}

struct AdvancedNotice: View {
  let text: String
  var title: String?
  var tone: NessieTone = .info

  init(_ text: String, title: String? = nil, tone: NessieTone = .info) {
    self.text = text
    self.title = title
    self.tone = tone
  }

  var body: some View { NessieNotice(text, title: title, tone: tone).nessiePageMargin() }
}

/// What the last write said: a refusal, or what it did.
struct AdvancedOutcome: View {
  @ObservedObject var actions: AdvancedActions

  var body: some View {
    if let error = actions.error { AdvancedNotice(error, tone: .danger) }
    if let notice = actions.notice { AdvancedNotice(notice, tone: .success) }
  }
}

struct AdvancedField<Content: View>: View {
  let label: String
  var required = false
  var help: String?
  var error: String?
  let content: Content

  init(
    _ label: String, required: Bool = false, help: String? = nil, error: String? = nil,
    @ViewBuilder content: () -> Content
  ) {
    self.label = label
    self.required = required
    self.help = help
    self.error = error
    self.content = content()
  }

  var body: some View {
    NessieFormField(label, isRequired: required, help: help, error: error) { content }.nessiePageMargin()
  }
}

/// A labelled line of text with its own margin.
struct AdvancedInput: View {
  let label: String
  @Binding var text: String
  var placeholder = ""
  var required = false
  var help: String?
  var error: String?
  var secure = false
  var code = false

  var body: some View {
    AdvancedField(label, required: required, help: help, error: error) {
      NessieTextField(placeholder, text: $text, isSecure: secure, hasError: error != nil)
        .textInputAutocapitalization(code || secure ? .never : .sentences)
        .autocorrectionDisabled(code || secure)
        .secretOnScreen(secure && !text.isEmpty)
    }
  }
}

struct AdvancedLongInput: View {
  let label: String
  @Binding var text: String
  var placeholder = ""
  var required = false
  var help: String?
  var error: String?
  var lines = 3
  var most = 12

  var body: some View {
    AdvancedField(label, required: required, help: help, error: error) {
      NessieTextArea(placeholder, text: $text, minLines: lines, maxLines: max(lines, most), hasError: error != nil)
    }
  }
}

struct AdvancedChoice<Value: Hashable>: View {
  let label: String
  @Binding var selection: Value
  let options: [NessieOption<Value>]
  var required = false
  var help: String?

  var body: some View {
    AdvancedField(label, required: required, help: help) {
      NessieSelect(label, selection: $selection, options: options)
    }
  }
}

struct AdvancedButton: View {
  let title: String
  var icon: NessieIconName?
  var variant: NessieButtonVariant = .secondary
  var destructive = false
  var loading = false
  var disabled = false
  let action: () -> Void

  init(
    _ title: String, icon: NessieIconName? = nil, variant: NessieButtonVariant = .secondary,
    destructive: Bool = false, loading: Bool = false, disabled: Bool = false, action: @escaping () -> Void
  ) {
    self.title = title
    self.icon = icon
    self.variant = variant
    self.destructive = destructive
    self.loading = loading
    self.disabled = disabled
    self.action = action
  }

  var body: some View {
    NessieButton(
      title, icon: icon, variant: variant, destructive: destructive, fullWidth: true, isLoading: loading,
      action: action
    )
    .disabled(disabled || loading)
    .nessiePageMargin()
  }
}

/// A value to carry elsewhere. It is not a secret.
struct AdvancedCopyField: View {
  let label: String
  let value: String
  @State private var copied = false

  var body: some View {
    AdvancedField(label) {
      NessieCodeBlock(value)
      NessieButton(copied ? adminText("common.copied") : adminText("common.copy"), icon: .copy) {
        UIPasteboard.general.string = value
        copied = true
      }
    }
    .task(id: copied) {
      guard copied else { return }
      try? await Task.sleep(for: .seconds(2))
      if !Task.isCancelled { copied = false }
    }
  }
}

/// A closed list of rows to open or close, each with its own heading.
struct AdvancedFold<Content: View>: View {
  let title: String
  var detail: String?
  let content: () -> Content
  @State private var open = false

  init(_ title: String, detail: String? = nil, @ViewBuilder content: @escaping () -> Content) {
    self.title = title
    self.detail = detail
    self.content = content
  }

  var body: some View {
    NessieDisclosure(title, detail: detail, isExpanded: $open) { content() }.nessiePageMargin()
  }
}

extension Binding where Value == Bool {
  /// Open while there is something to show; closing lets go of it.
  static func advancedPresence<Item>(_ item: Binding<Item?>) -> Binding<Bool> {
    Binding(get: { item.wrappedValue != nil }, set: { if !$0 { item.wrappedValue = nil } })
  }
}
