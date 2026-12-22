import NessieUI
import SwiftUI

/// A letter edited where it stands. Copy this for an email before it is sent, or any page that is
/// written rather than filled in.
///
/// Structure: a plain `NessieScreen` with no card and no gap between its lines; the heading in
/// `NessieInlineField`s; the text in a `NessieRichTextEditor` of the `page` style, which is as tall as
/// what is written; the signature right under it, in the same type, because it is part of what is
/// sent. The page scrolls, never the text. `NessieRichTextBar` stands above the keyboard only while the
/// text is edited. Send is the primary action of the top bar and everything else is in More. What is
/// typed saves itself. Cc shows while an address is edited and stays only when it is filled in.
struct EmailExample: View {
  private enum Address { case recipient, copy }

  @StateObject private var editor = NessieRichTextState()
  @State private var recipient = "ana@example.com"
  @State private var copy = ""
  @State private var from = "robin@example.com"
  @State private var subject = "Your invoice for June"
  @State private var message = """
    Hello Ana,

    the June invoice is ready. You asked for **two cost centres**, so there are two documents:

    - Design, 40 hours
    - Support, 12 hours

    Tell me if either of them should go to somebody else.
    """
  @State private var address: Address?
  @State private var addressing = false

  private let signature = "Robin Marsh\nBrightwater Ltd\n+44 20 7946 0018"
  private var senders: [NessieMenuItem] {
    ["robin@example.com", "hello@example.com"].map { sender in
      NessieMenuItem(sender, selected: from == sender) { from = sender }
    }
  }
  private var attachments: [NessieMenuItem] {
    [
      NessieMenuItem("Photo library", icon: .image, action: noop),
      NessieMenuItem("Video", icon: .fileVideo, action: noop),
      NessieMenuItem("Document", icon: .file, action: noop)
    ]
  }

  private func focus(_ field: Address, _ focused: Bool) {
    if focused { address = field } else if address == field { address = nil }
  }

  var body: some View {
    NessieScreen(spacing: NessieSpace.s0) {
      NessieInlineField("To", text: $recipient) { focus(.recipient, $0) }
      if addressing || !copy.isEmpty {
        NessieInlineField("Cc", text: $copy) { focus(.copy, $0) }.transition(.opacity)
      }
      NessieInlineField("From") {
        NessieMenu(items: senders) {
          HStack(spacing: NessieSpace.s4) {
            Text(from).nessieText(.body, .ink)
            NessieIcon(.unfold, size: .sm, role: .inkSubtle)
          }
        }
      }
      NessieInlineField("Subject", text: $subject)
      VStack(alignment: .leading, spacing: NessieSpace.s24) {
        NessieRichTextEditor(
          "Message", text: $message, labels: richTextExampleLabels, style: .page, state: editor)
        Text(signature).nessieText(.body, .ink)
      }
      .padding(.top, NessieSpace.s16)
      .nessiePageMargin()
    }
    .nessieAnimation(value: addressing || !copy.isEmpty)
    .task(id: address) {
      // Moving from To to Cc leaves both of them for a moment.
      if address == nil { try? await Task.sleep(for: .milliseconds(200)) }
      if !Task.isCancelled { addressing = address != nil }
    }
    .safeAreaInset(edge: .bottom, spacing: NessieSpace.s0) {
      if editor.isFocused { NessieRichTextBar(editor, labels: richTextExampleLabels, attachments: attachments) }
    }
    .nessieTopBar(
      "Ana Novak",
      overflow: [
        [
          NessieMenuItem("Schedule", icon: .calendarClock, action: noop),
          NessieMenuItem("History", icon: .history, action: noop)
        ],
        [NessieMenuItem("Delete", icon: .trash, destructive: true, action: noop)]
      ],
      primary: NessieBarAction(.paperPlane, label: "Send", action: noop))
  }
}
