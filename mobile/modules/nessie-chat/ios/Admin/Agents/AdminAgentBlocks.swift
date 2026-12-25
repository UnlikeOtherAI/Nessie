import NessieUI
import SwiftUI

/// The few blocks every agent screen and sheet is made of, each keeping the page's own margin.

/// Something the reader should know, with what they may do about it.
struct AdminAgentNote<Actions: View>: View {
  let words: String
  let title: String?
  let tone: NessieTone
  let onDismiss: (() -> Void)?
  @ViewBuilder let actions: () -> Actions

  init(
    _ words: String, title: String? = nil, tone: NessieTone = .info, onDismiss: (() -> Void)? = nil,
    @ViewBuilder actions: @escaping () -> Actions
  ) {
    self.words = words
    self.title = title
    self.tone = tone
    self.onDismiss = onDismiss
    self.actions = actions
  }

  var body: some View {
    NessieNotice(words, title: title, tone: tone, onDismiss: onDismiss, actions: actions).nessiePageMargin()
  }
}

extension AdminAgentNote where Actions == EmptyView {
  init(_ words: String, title: String? = nil, tone: NessieTone = .info, onDismiss: (() -> Void)? = nil) {
    self.init(words, title: title, tone: tone, onDismiss: onDismiss) { EmptyView() }
  }
}

/// An action across the whole width.
struct AdminAgentButton: View {
  let title: String
  var icon: NessieIconName?
  var variant: NessieButtonVariant = .secondary
  var destructive = false
  var busy = false
  var enabled = true
  let action: () -> Void

  init(
    _ title: String, icon: NessieIconName? = nil, variant: NessieButtonVariant = .secondary,
    destructive: Bool = false, busy: Bool = false, enabled: Bool = true, action: @escaping () -> Void
  ) {
    self.title = title
    self.icon = icon
    self.variant = variant
    self.destructive = destructive
    self.busy = busy
    self.enabled = enabled
    self.action = action
  }

  var body: some View {
    NessieButton(
      title, icon: icon, variant: variant, destructive: destructive, fullWidth: true, isLoading: busy, action: action
    )
    .disabled(!enabled || busy)
    .nessiePageMargin()
  }
}

/// A labelled control.
struct AdminAgentField<Content: View>: View {
  let label: String
  let required: Bool
  let help: String?
  let error: String?
  @ViewBuilder let content: () -> Content

  init(
    _ label: String, required: Bool = false, help: String? = nil, error: String? = nil,
    @ViewBuilder content: @escaping () -> Content
  ) {
    self.label = label
    self.required = required
    self.help = help
    self.error = error
    self.content = content
  }

  var body: some View {
    NessieFormField(label, isRequired: required, help: help, error: error, content: content).nessiePageMargin()
  }
}

/// A sentence or two of explanation.
struct AdminAgentLine: View {
  let words: String
  var role: NessieTextStyle = .label
  var color: NessieColorRole = .inkMuted

  init(_ words: String, role: NessieTextStyle = .label, color: NessieColorRole = .inkMuted) {
    self.words = words
    self.role = role
    self.color = color
  }

  var body: some View {
    Text(words)
      .nessieText(role, color)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      .nessiePageMargin()
  }
}

/// Formatted text an agent or a person wrote, with its links opened inside the app.
struct AdminAgentMarkdown: View {
  let words: String

  var body: some View { AdminAgentRichText(words: words).nessiePageMargin() }
}

/// The same inside something that has a margin already, such as a message.
struct AdminAgentRichText: View {
  let words: String
  @Environment(\.dynamicTypeSize) private var textSize

  var body: some View {
    NessieRichText(attributed: AttributedString(NessieRichMarkdown(words, size: textSize).rendered))
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// A picture this server keeps, drawn no larger than it is.
struct AdminAgentPhoto: View {
  let session: AdminSession
  let path: String
  @State private var picture: UIImage?

  var body: some View {
    Group {
      if let picture {
        Image(uiImage: picture).resizable().scaledToFit()
          .frame(maxWidth: picture.size.width, maxHeight: picture.size.height, alignment: .leading)
          .accessibilityHidden(true)
      } else {
        LoadStandIn()
      }
    }
    .task(id: path) {
      let bytes = try? await session.api.bytes(path)
      if !Task.isCancelled { picture = bytes.flatMap(UIImage.init(data:)) }
    }
  }
}
