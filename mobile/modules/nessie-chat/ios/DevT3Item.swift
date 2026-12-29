import NessieUI
import SwiftUI

/// A message of a T3 thread: a person's words as typed, the agent's drawn as Markdown, each copyable.
struct DevT3Bubble: View {
  let user: Bool
  let text: String
  let when: String
  var note = ""
  var heading = ""
  var channel = false
  @State private var copied = false

  private func copy() {
    UIPasteboard.general.string = text
    copied = true
    Task {
      try? await Task.sleep(for: .milliseconds(1500))
      copied = false
    }
  }

  var body: some View {
    let author = devText(user ? "chat.role.user" : "chat.role.assistant")
    if channel {
      NessieMessageRow(author: author, time: DevTime.clock(when), avatar: NessieAvatar(name: author)) {
        VStack(alignment: .leading, spacing: NessieSpace.s6) {
          if user { Text(text).textSelection(.enabled) } else { ChatMarkdown(text: text) }
          if !text.isEmpty {
            NessieButton(devText(copied ? "t3Session.copied" : "t3Session.copy"), variant: .plain, size: .compact) {
              copy()
            }.accessibilityLabel(devText("t3Session.copyMessage"))
          }
        }
      }
    } else {
      VStack(alignment: user ? .trailing : .leading, spacing: NessieSpace.s0) {
        if !heading.isEmpty { Text(heading).nessieText(.captionStrong, .ink) }
        if user {
          NessieBubble(isMine: true) {
            Text(text).nessieText(.body).textSelection(.enabled)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
        } else { ChatMarkdown(text: text) }
        HStack(spacing: NessieSpace.s4) {
          let caption = devDetails(DevTime.clock(when), note)
          if !caption.isEmpty { Text(caption).nessieText(.caption, .inkMuted) }
          if !text.isEmpty {
            Button(action: copy) {
              NessieIcon(copied ? .check : .copy, size: .sm, role: .inkMuted)
                .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
                .contentShape(Rectangle())
            }
            .buttonStyle(.nessieFade)
            .accessibilityLabel(devText(copied ? "t3Session.copied" : "t3Session.copyMessage"))
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: user ? .trailing : .leading)
    }
  }
}
