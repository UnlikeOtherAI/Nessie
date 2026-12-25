import SwiftUI

/// A typed setting that saves as the person stops typing: a value that does not pass is held with its
/// rule under the box and drawn back to the saved one when the person leaves it.
struct AccountsSetting: View {
  let title: String
  let value: String
  var help = ""
  var placeholder = ""
  var limit = 2000
  var rule = ""
  var keyboard = UIKeyboardType.default
  var valid: (String) -> Bool = { _ in true }
  let save: (String) -> Void
  @State private var draft: String?
  @FocusState private var focused: Bool

  private var text: String { draft ?? value }
  private var invalid: Bool { draft != nil && !valid(text) }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(title).font(.caption).foregroundStyle(.secondary)
      TextField(placeholder.isEmpty ? title : placeholder,
        text: Binding(get: { text }, set: { draft = String($0.prefix(limit)) }), axis: .vertical)
        .keyboardType(keyboard)
        .textInputAutocapitalization(keyboard == .default ? .sentences : .never)
        .focused($focused)
        .accessibilityLabel(title)
      if invalid && !rule.isEmpty { AccountsWarning(text: rule) }
      if !help.isEmpty { AccountsHint(text: help) }
    }
    .task(id: draft) {
      try? await Task.sleep(nanoseconds: 1_000_000_000)
      if !Task.isCancelled { commit() }
    }
    .onChange(of: focused) { inside in
      guard !inside else { return }
      commit()
      if invalid { draft = nil }
    }
    .onChange(of: value) { saved in if draft == saved || !focused { draft = nil } }
    .onDisappear { commit() }
  }

  private func commit() {
    guard let draft, draft != value, valid(draft) else { return }
    save(draft)
  }
}

/// A value a person takes elsewhere, with the button that copies it.
struct AccountsCopyRow: View {
  let title: String
  let value: String
  var copyTitle = accountsText("web.install.copyCode")
  @State private var copied = false

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(title).font(.caption).foregroundStyle(.secondary)
      Text(value).font(.footnote.monospaced()).textSelection(.enabled)
      Button {
        UIPasteboard.general.string = value
        copied = true
      } label: {
        Label(copyTitle, systemImage: copied ? "checkmark" : "doc.on.doc")
      }
      .buttonStyle(.borderless)
    }
    .task(id: copied) {
      guard copied else { return }
      try? await Task.sleep(nanoseconds: 2_000_000_000)
      copied = false
    }
  }
}
