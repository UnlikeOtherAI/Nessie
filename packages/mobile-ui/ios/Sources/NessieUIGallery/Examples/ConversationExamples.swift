import NessieUI
import SwiftUI

struct ExampleMessage: Identifiable {
  let id: Int
  let author: String
  let time: String
  let text: String
  var isAgent = false
  var reactions: [NessieReaction] = []
}

/// A conversation. Copy this for a channel, a direct message, a ticket’s comments, a customer chat.
///
/// Structure: `NessieScreen(scrolls: false)` holding a `ScrollView` anchored to the bottom;
/// `NessieLoadMore` titled “Earlier messages” as the first row, because history loads backwards and
/// only when asked; `NessieTranscriptDivider`s for days and for where the reader left off;
/// `NessieMessageRow`s; the `NessieComposer` pinned with `nessieBottomBar`. A message being sent is
/// shown at once and dimmed; one that failed says so under itself with a way to send it again.
struct ConversationExample: View {
  @State private var draft = ""
  @State private var earlier = NessiePagingState.more
  @State private var messages: [ExampleMessage] = [
    ExampleMessage(
      id: 1, author: "Ana Novak", time: "09:41",
      text: "Can we split the Brightwater invoice across two cost centres?"),
    ExampleMessage(
      id: 2, author: "Billing agent", time: "09:42",
      text: "Yes. I’ve drafted both invoices; they need your approval before I send them.", isAgent: true,
      reactions: [NessieReaction("👍", count: 2, isMine: true)]),
    ExampleMessage(id: 3, author: "Ben Okoro", time: "09:44", text: "The purchase order is attached to the ticket.")
  ]
  @State private var pending: ExampleMessage?

  private func send() {
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard pending == nil, !text.isEmpty else { return }
    pending = ExampleMessage(id: messages.count + 1, author: "Dana Petrova", time: "now", text: text)
    draft = ""
    Task {
      try? await Task.sleep(nanoseconds: 700_000_000)
      if let sent = pending { messages.append(sent) }
      pending = nil
    }
  }

  private func row(_ message: ExampleMessage, state: NessieMessageState = .sent) -> some View {
    NessieMessageRow(
      author: message.author, time: message.time,
      avatar: NessieAvatar(
        name: message.author, icon: message.isAgent ? .bot : nil, shape: message.isAgent ? .tile : .circle),
      tag: message.isAgent ? "Agent" : nil, state: state, reactions: message.reactions,
      menu: [[NessieMenuItem("Reply in thread", icon: .reply) {}, NessieMenuItem("Copy text", icon: .copy) {}]]
    ) {
      // NessieRichText uses the message content slot so links stay in the paragraph.
      if message.id == 3 {
        RichTextSample()
      } else {
        Text(message.text).nessieText(.body, .ink)
      }
    }
  }

  var body: some View {
    NessieScreen(width: .full, scrolls: false) {
      ScrollView {
        VStack(alignment: .leading, spacing: NessieSpace.s0) {
          NessieLoadMore(earlier, title: "Earlier messages") { earlier = .finished }
          NessieTranscriptDivider("Today")
          ForEach(messages.prefix(2)) { row($0) }
          NessieTranscriptDivider("New messages", mark: .unread)
          ForEach(messages.dropFirst(2)) { row($0) }
          if let pending { row(pending, state: .sending) }
        }
        .padding(.vertical, NessieSpace.s8)
      }
      .defaultScrollAnchor(.bottom)
      .scrollDismissesKeyboard(.interactively)
    }
    .nessieBottomBar {
      NessieComposer(
        text: $draft, placeholder: "Message #finance", isBusy: pending != nil,
        leading: NessieBarAction(.plusCircle, label: "Add") {},
        trailing: NessieBarAction(.microphone, label: "Dictate") {}, onSend: send)
    }
    .nessieTopBar(
      "#finance", actions: [NessieBarAction(.search, label: "Search") {}],
      overflow: [[NessieMenuItem("Members", icon: .users) {}, NessieMenuItem("Mute", icon: .mute) {}]])
  }
}

/// Everything that opens over a screen. Copy the one that fits; do not invent a fifth.
///
/// - `nessieSheet`: a short task that returns here. With a `confirm` action it shows Cancel and that
///   action; without one it shows Close.
/// - `nessieSelectSheet`: picking from a long list.
/// - `nessieConfirm`: before something that cannot be taken back. The button names the act.
/// - `nessieActions`: a few ways to go on from one tap.
/// - `NessieAttachmentPreview`: a local attachment shown in a large sheet.
/// - `nessieToast`: a passing confirmation, with one action to take it back.
struct OverlaysExample: View {
  @State private var showPreview = false
  @State private var proofPage = 1
  @State private var showRename = false
  @State private var showOwner = false
  @State private var confirmDelete = false
  @State private var showActions = false
  @State private var toast: NessieToast?
  @State private var name = "Northwind Trading"
  @State private var owner: String? = "Ana Novak"

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessieSection("Sheets", footer: "A sheet is for a task that ends where it started.") {
        NessieListRow("Proof.pdf", leading: .icon(.fileText), accessory: .chevron) { showPreview = true }
        NessieListRow("Rename", leading: .icon(.pencil), accessory: .value(name)) { showRename = true }
        NessieListRow("Owner", leading: .icon(.person), accessory: .value(owner ?? "No one")) { showOwner = true }
      }
      NessieSection("Dialogs") {
        NessieListRow("Share or export", leading: .icon(.share), accessory: .chevron) { showActions = true }
        NessieListRow("Delete client", leading: .icon(.trash, tone: .danger), destructive: true) {
          confirmDelete = true
        }
      }
      NessieSection("Toast") {
        NessieListRow("Archive", leading: .icon(.archive)) {
          toast = NessieToast("Client archived", actionTitle: "Undo")
        }
      }
    }
    .nessieTopBar("Client")
    .nessieSheet("Proof.pdf", isPresented: $showPreview, size: .large, scrolls: false) {
      NessieAttachmentPreview(
        title: "Proof.pdf", image: AttachmentExample.pageImage(proofPage), loadingLabel: "Loading…",
        page: proofPage, pageCount: 2, onPageChange: { proofPage = $0 })
    }
    .nessieSheet(
      "Rename client", isPresented: $showRename,
      confirm: NessieSheetAction("Save", disabled: name.isEmpty) { showRename = false }
    ) {
      NessieFormField("Name", isRequired: true) { NessieTextField("Client name", text: $name) }
        .nessiePageMargin()
    }
    .nessieSelectSheet(
      "Owner", isPresented: $showOwner, options: ExampleData.owners.map { NessieOption($0, $0) },
      selection: $owner, emptyTitle: "No one matches"
    )
    .nessieConfirm(
      "Delete Northwind Trading?", isPresented: $confirmDelete,
      message: "Its tickets and invoices are kept. This cannot be undone.", confirmTitle: "Delete client",
      cancelTitle: "Keep client"
    ) { toast = NessieToast("Client deleted") }
    .nessieActions(
      "Northwind Trading", isPresented: $showActions,
      items: [NessieMenuItem("Share link") {}, NessieMenuItem("Export as PDF") {}], cancelTitle: "Cancel"
    )
    .nessieToast($toast)
  }
}
