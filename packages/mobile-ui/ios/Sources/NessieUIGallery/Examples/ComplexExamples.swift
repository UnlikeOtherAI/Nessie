import NessieUI
import SwiftUI

/// Complex chat composition: inbox rows, message actions, reactions, reply threads, attachments,
/// failed retry and a staged composer. Copy parts of this when building Channels, Threads or Clients.
///
/// Structure: `NessieScreen(width: .full)` showing a compact `NessieConversationRow` switcher above
/// an active transcript; messages demonstrate `NessieMoreButton`/`NessieMenu`, `NessieReactionChip`,
/// `NessieReplySummary`, `NessieAttachmentPill`, `NessieRichText`, and `.sending`/`.failed` states;
/// `NessieComposer` in `nessieBottomBar` holds a staged `NessieAttachmentPill` ready to send.
struct ChatActionsExample: View {
  @State private var selectedChat = "finance"
  @State private var draft = "Approved — please send both split invoices today."
  @State private var reacted = true

  private var actionsMenu: [[NessieMenuItem]] {
    [
      [
        NessieMenuItem("Reply in thread", icon: .reply) {},
        NessieMenuItem("Copy text", icon: .copy) {},
        NessieMenuItem("Pin message", icon: .pin) {}
      ],
      [NessieMenuItem("Delete message", icon: .trash, destructive: true) {}]
    ]
  }

  var body: some View {
    NessieScreen(width: .full, scrolls: true) {
      NessieSection("Active conversations", style: .plain) {
        NessieConversationRow(
          "Daily invoices", preview: "Drafted both invoices for approval.", time: "09:44", unreadCount: 3,
          sourceIcon: .calendarClock, sourceLabel: "Schedule", isSelected: selectedChat == "finance",
          runningLabel: "Running", unreadLabel: "3 unread"
        ) { selectedChat = "finance" }
        NessieConversationRow(
          "Brightwater PO", preview: "Attachment failed to sync.", time: "09:31",
          sourceIcon: .checklist, sourceLabel: "Project", isSelected: selectedChat == "po", failedLabel: "Failed"
        ) { selectedChat = "po" }
      }
      NessieTranscriptDivider("Today · #finance")
      NessieMessageRow(
        author: "Billing agent", time: "09:42",
        avatar: NessieAvatar(name: "Billing agent", icon: .bot, shape: .tile),
        tag: "Agent", note: "edited",
        reactions: [NessieReaction("👍", count: reacted ? 2 : 1, isMine: reacted), NessieReaction("🎉", count: 1)],
        menu: actionsMenu, onReact: { _ in reacted.toggle() }
      ) {
        VStack(alignment: .leading, spacing: NessieSpace.s8) {
          RichTextSample()
          NessieAttachmentPill(name: "INV-20418-split.pdf", detail: "120 KB", icon: .fileText, action: {})
          Flow {
            NessieReactionChip(NessieReaction("👍", count: reacted ? 2 : 1, isMine: reacted)) { reacted.toggle() }
            NessieMenu(sections: actionsMenu) {
              NessieButton("Message actions", icon: .chevronDown, size: .compact) {}.allowsHitTesting(false)
            }
            NessieMoreButton(sections: actionsMenu)
          }
          NessieReplySummary(
            "3 replies", detail: "Last reply 4 m ago", unread: 2, names: ["Ana Novak", "Ben Okoro"],
            unreadLabel: "2 unread") {}
        }
      }
      NessieTranscriptDivider("Delivery states", mark: .unread)
      NessieMessageRow(
        author: "You", time: "09:45", avatar: NessieAvatar(name: "Dana Petrova"),
        text: "Sending the purchase order reference now.", state: .sending)
      NessieMessageRow(
        author: "You", time: "09:45", avatar: NessieAvatar(name: "Dana Petrova"),
        text: "Approve both invoices and notify Brightwater.",
        state: .failed("Not sent. You’re offline."), onRetry: {})
    }
    .nessieBottomBar {
      NessieComposer(
        text: $draft, placeholder: "Reply in #finance",
        leading: NessieBarAction(.plusCircle, label: "Add") {}, onSend: noop
      ) {
        NessieAttachmentPill(name: "PO-7731.pdf", detail: "64 KB", icon: .fileText, onRemove: {})
      }
    }
    .nessieTopBar(
      "Chat actions", subtitle: "#finance · 3 unread",
      actions: [NessieBarAction(.search, label: "Search") {}], overflow: actionsMenu)
  }
}

/// Concrete open states of every complex overlay: form sheet, searchable select sheet, paginated
/// attachment preview and confirmation toast. Pair with `OverlaysExample` to see both triggers and
/// open surfaces in the screenshot catalogue.
struct OverlayStatesExample: View {
  @State private var name = "Northwind Trading"
  @State private var owner: String? = "ana"
  @State private var toast: NessieToast? = NessieToast("Client archived", actionTitle: "Undo", duration: 3600)

  private let people = [
    NessieOption("ana", "Ana Novak", detail: "Finance"),
    NessieOption("ben", "Ben Okoro", detail: "Support"),
    NessieOption("chen", "Chen Li", detail: "Sales")
  ]

  var body: some View {
    NessieScreen(surface: .grouped, width: .full) {
      Specimen("NessieSheetScaffold", "Open form sheet with Save and Cancel.", bleeds: true) {
        Frame(height: 220) {
          NessieSheetScaffold("Rename client", confirm: NessieSheetAction("Save") {}, onClose: noop) {
            NessieFormField("Name", isRequired: true) { NessieTextField("Client name", text: $name) }
              .nessiePageMargin()
          }
        }
      }
      Specimen("NessieSelectSheet", "Open picker sheet with active selection.", bleeds: true) {
        Frame(height: 270) {
          NessieSelectSheet("Owner", options: people, selection: $owner, emptyTitle: "No one matches", onClose: {})
        }
      }
      Specimen("NessieAttachmentPreview", "Open attachment preview with PDF pagination.", bleeds: true) {
        Frame(height: 240) {
          NessieAttachmentPreview(
            title: "Proof.pdf", image: AttachmentExample.pageImage(1), loadingLabel: "Loading…",
            page: 1, pageCount: 2, onPageChange: { _ in })
        }
      }
      Specimen("NessieToast", "Visible passing confirmation with Undo.", bleeds: true) {
        Frame(height: 110) {
          Text("Client list").nessieText(.label, .inkSubtle).padding(NessieSpace.s16)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .nessieToast($toast)
        }
      }
    }
    .nessieTopBar("Open overlays")
  }
}
