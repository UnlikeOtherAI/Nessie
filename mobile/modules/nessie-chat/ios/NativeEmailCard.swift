import NessieUI
import SwiftUI

/// The email a message points at, as the web's `EmailChatCard`: each conversation by sender and
/// subject, its latest message opened in place, and a way to the whole of it. The mailbox still
/// decides who may read it, so a refused read shows no mail.
struct NativeEmailCard: View {
  let card: ChatCardContext

  static func shows(_ doorway: ChatValue) -> Bool {
    doorway["mode"].text == "thread" || !doorway["threadIds"].items.isEmpty
  }

  private var doorway: ChatValue { card.metadata["mailSurfaceDoorway"] }
  private var threads: [String] {
    doorway["mode"].text == "thread"
      ? [doorway["threadId"].text].filter { !$0.isEmpty } : doorway["threadIds"].items.map(\.text)
  }

  var body: some View {
    ChatCardShell {
      if threads.count > 1 { ChatCardHeader(title: L("Selected mail conversations")) }
      ForEach(threads, id: \.self) { NativeEmailRow(card: card, thread: $0) }
    }
  }
}

private struct NativeEmailRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  let thread: String

  @State private var message: ChatValue = .null
  @State private var failed = false
  @State private var expanded = false
  @State private var attempt = 0

  private var doorway: ChatValue { card.metadata["mailSurfaceDoorway"] }
  private var folder: String {
    let folder = doorway["folder"].text
    return folder.isEmpty ? "" : "?folder=" + ClientsLink.segment(folder)
  }
  private var account: String {
    ClientsLink.segment(doorway["source"].text) + "/" + ClientsLink.segment(doorway["accountId"].text)
  }
  private var received: String? {
    guard let date = chatDate(message["receivedAt"].text) else { return nil }
    return date.formatted(.dateTime.locale(chatLocale()).day().month().year())
  }
  private var subject: String {
    message["subject"].text.isEmpty ? L("(No subject)") : message["subject"].text
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if message != .null {
        NessieListRow(
          message["from"].text.isEmpty ? L("Unknown sender") : message["from"].text, subtitle: subject,
          meta: received
        ) { expanded.toggle() }
        if expanded {
          if message["bodyFormat"].text == "html" {
            ClientsNativeHTMLView(html: message["body"].text, remoteImages: false)
          } else {
            Text(verbatim: message["body"].text).font(.footnote).textSelection(.enabled)
          }
          NessieLink(L("Show whole email")) {
            card.navigate(
              "/channels/inbox/mail/" + account + "/threads/" + ClientsLink.segment(thread) + folder)
          }
        }
      } else if failed {
        Text(L("This email is no longer available to you. Check mailbox settings."))
          .font(.footnote).foregroundStyle(palette.textMuted)
        NessieLink(L("Try again")) { attempt += 1 }
      } else {
        NessieSpinner(L("Loading email…"))
      }
    }
    .task(id: [card.api.owner, thread, String(attempt)]) { await load() }
  }

  @MainActor private func load() async {
    failed = false
    do {
      let found = try await card.api.get(
        "/api/v1/comms/mail/accounts/" + account + "/threads/" + ClientsLink.segment(thread) + folder,
        forceNetwork: true)
      guard !Task.isCancelled, card.api.isActive else { return }
      message = found["messages"].items.last ?? .null
      failed = message == .null
    } catch {
      guard !Task.isCancelled, card.api.isActive else { return }
      // A failed read hides mail shown before it, as access may be gone.
      message = .null
      failed = true
    }
  }
}
