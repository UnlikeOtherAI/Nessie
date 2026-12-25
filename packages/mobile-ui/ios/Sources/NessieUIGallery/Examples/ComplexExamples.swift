import NessieUI
import SwiftUI

/// Complex chat composition: selectable conversation rows, one canonical message with rich text,
/// attachment, reactions, overflow actions and expandable reply thread, plus sending/failed retry
/// states and a pinned composer with a removable staged attachment.
struct ChatActionsExample: View {
  @State private var selectedChat = "finance"
  @State private var financeDraft = "Approved — please send both split invoices today."
  @State private var poDraft = "Re-uploading PO-7731.pdf now."
  @State private var liked = true
  @State private var celebrated = false
  @State private var showThread = false
  @State private var failedState: NessieMessageState = .failed("Not sent. You’re offline.")
  @State private var hasAttachment = true

  private var actionsMenu: [[NessieMenuItem]] {
    [
      [
        NessieMenuItem("Reply in thread", icon: .reply) { showThread.toggle() },
        NessieMenuItem("Copy text", icon: .copy) {},
        NessieMenuItem("Pin message", icon: .pin) {}
      ],
      [NessieMenuItem("Delete message", icon: .trash, destructive: true) {}]
    ]
  }

  private var draftBinding: Binding<String> {
    selectedChat == "finance" ? $financeDraft : $poDraft
  }

  private func toggleReaction(_ reaction: NessieReaction) {
    if reaction.emoji == "👍" { liked.toggle() } else if reaction.emoji == "🎉" { celebrated.toggle() }
  }

  private func retryFailed() {
    failedState = .sending
    Task {
      try? await Task.sleep(nanoseconds: 500_000_000)
      failedState = .sent
    }
  }

  private var activeMessage: some View {
    NessieMessageRow(
      author: "Billing agent", time: "09:42",
      avatar: NessieAvatar(name: "Billing agent", icon: .bot, shape: .tile),
      tag: "Agent", note: "edited",
      reactions: [
        NessieReaction("👍", count: liked ? 2 : 1, isMine: liked),
        NessieReaction("🎉", count: celebrated ? 2 : 1, isMine: celebrated)
      ],
      menu: actionsMenu, onReact: toggleReaction
    ) {
      VStack(alignment: .leading, spacing: NessieSpace.s6) {
        if selectedChat == "finance" {
          RichTextSample()
          NessieAttachmentPill(name: "INV-20418-split.pdf", detail: "120 KB", icon: .fileText, action: {})
        } else {
          Text("PO-7731.pdf timed out during upload; retry or re-attach below.").nessieText(.body, .ink)
        }
        NessieReplySummary(
          showThread ? "Hide 3 replies" : "3 replies", detail: "Last reply 4 m ago", unread: showThread ? 0 : 2,
          names: ["Ana Novak", "Ben Okoro"], unreadLabel: "2 unread"
        ) { showThread.toggle() }
        if showThread {
          NessieInset {
            Text("Ana Novak: Split 60/40 between UK and CZ cost centres.").nessieText(.label, .ink)
          }
        }
      }
    }
  }

  var body: some View {
    NessieScreen(width: .full, scrolls: true, spacing: NessieSpace.s8) {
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
      NessieTranscriptDivider(selectedChat == "finance" ? "Today · #finance" : "Today · #brightwater-po")
      activeMessage
      NessieTranscriptDivider("Delivery states", mark: .unread)
      NessieMessageRow(
        author: "You", time: "09:45", avatar: NessieAvatar(name: "Dana Petrova"),
        text: "Sending the purchase order reference now.", state: .sending)
      NessieMessageRow(
        author: "You", time: "09:45", avatar: NessieAvatar(name: "Dana Petrova"),
        text: "Approve both invoices and notify Brightwater.",
        state: failedState, onRetry: retryFailed)
    }
    .nessieBottomBar {
      NessieComposer(
        text: draftBinding, placeholder: selectedChat == "finance" ? "Reply in #finance" : "Reply in #brightwater-po",
        leading: NessieBarAction(.plusCircle, label: "Add") { hasAttachment = true }, onSend: noop
      ) {
        if hasAttachment {
          NessieAttachmentPill(
            name: "PO-7731.pdf", detail: "64 KB", icon: .fileText, onRemove: { hasAttachment = false })
        }
      }
    }
    .nessieTopBar(
      selectedChat == "finance" ? "#finance · Actions" : "#brightwater-po · Actions",
      actions: [NessieBarAction(.search, label: "Search") {}], overflow: actionsMenu)
  }
}

/// Concrete open states of complex overlays: form sheet, searchable select sheet (>8 choices),
/// paginated attachment preview and confirmation toast.
struct OverlayStatesExample: View {
  @State private var name = "Northwind Trading"
  @State private var owner: String? = "ana"
  @State private var page = 1
  @State private var toast: NessieToast? = NessieToast("Client archived", actionTitle: "Undo", duration: 3600)

  private let people = [
    NessieOption("ana", "Ana Novak", detail: "Finance"),
    NessieOption("ben", "Ben Okoro", detail: "Support"),
    NessieOption("chen", "Chen Li", detail: "Sales"),
    NessieOption("dana", "Dana Petrova", detail: "Operations"),
    NessieOption("eli", "Eli Stone", detail: "Engineering"),
    NessieOption("fiona", "Fiona Patel", detail: "Legal"),
    NessieOption("gabe", "Gabe Morales", detail: "Billing"),
    NessieOption("hana", "Hana Kovar", detail: "Accounts"),
    NessieOption("ivan", "Ivan Rossi", detail: "Advisory")
  ]

  var body: some View {
    NessieScreen(surface: .grouped, width: .full) {
      Specimen("NessieSheetScaffold", "Open form sheet with Save and Cancel.", bleeds: true) {
        Frame(height: 210) {
          NessieSheetScaffold("Rename client", confirm: NessieSheetAction("Save") {}, onClose: noop) {
            NessieFormField("Name", isRequired: true) { NessieTextField("Client name", text: $name) }
              .nessiePageMargin()
          }
        }
      }
      Specimen("NessieSelectSheet", "Searchable picker sheet (9 choices trigger search).", bleeds: true) {
        Frame(height: 310) {
          NessieSelectSheet("Owner", options: people, selection: $owner, emptyTitle: "No one matches", onClose: {})
        }
      }
      Specimen("NessieAttachmentPreview", "Paginated attachment preview (page \(page) of 2).", bleeds: true) {
        Frame(height: 230) {
          NessieAttachmentPreview(
            title: "Proof.pdf", image: AttachmentExample.pageImage(page), loadingLabel: "Loading…",
            page: page, pageCount: 2, onPageChange: { page = $0 })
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
