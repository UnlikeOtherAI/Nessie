import NessieUI
import SwiftUI

struct ScreensPage: View {
  @State private var tab = "inbox"
  @State private var owner: String? = "ana"
  @State private var name = "Northwind Trading"

  private let people = [
    NessieOption("ana", "Ana Novak", detail: "Finance"), NessieOption("ben", "Ben Okoro", detail: "Support"),
    NessieOption("chen", "Chen Li", detail: "Sales")
  ]

  private var overflow: [[NessieMenuItem]] {
    [[NessieMenuItem("Mark all read", icon: .markRead) {}], [NessieMenuItem("Archive", icon: .archive) {}]]
  }

  var body: some View {
    Specimen("NessieTopBar · nessieTopBar", "Where you are, the way back, two actions, More, and Send.", bleeds: true) {
      NessieTopBar("Inbox", leading: .menu({}), actions: [NessieBarAction(.search, label: "Search") {}])
      NessieTopBar(
        "Brightwater Ltd", subtitle: "INV-20418", leading: .back({}),
        actions: [NessieBarAction(.share, label: "Share") {}, NessieBarAction(.pencil, label: "Edit") {}],
        overflow: overflow)
      NessieTopBar("New ticket", leading: .close({}))
      NessieTopBar(
        "Ana Novak", leading: .back({}), overflow: overflow, primary: NessieBarAction(.paperPlane, label: "Send") {})
      NessieTopBar("Notifications", actions: [NessieBarAction(.notifications, label: "Alerts", badge: 4) {}])
    }
    Specimen("NessiePageHeader", "The heading of a page inside its scroll.", bleeds: true) {
      NessiePageHeader("Invoices", subtitle: "Everything you have sent this year.", eyebrow: "Finance") {
        NessieButton("New", icon: .plus, variant: .primary, size: .compact) {}
      }
    }
    Specimen("NessieTabBar", "Three to five destinations. Never an action.", bleeds: true) {
      NessieTabBar(
        selection: $tab,
        items: [
          NessieTabItem("inbox", "Inbox", icon: .inbox, badge: 3),
          NessieTabItem("channels", "Channels", icon: .channel),
          NessieTabItem("work", "Work", icon: .checklist),
          NessieTabItem("clients", "Clients", icon: .contacts),
          NessieTabItem("more", "More", icon: .more)
        ])
    }
    Specimen("nessieBottomBar", "The actions that finish a screen, pinned above the bottom edge.") {
      Frame(height: 150) {
        Text("Screen content").nessieText(.label, .inkSubtle).padding(NessieSpace.s16)
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
          .nessieBottomBar {
            NessieButtonRow {
              NessieButton("Send invoice", variant: .primary, fullWidth: true) {}
              NessieButton("Save draft", fullWidth: true) {}
            }
          }
      }
      .padding(.horizontal, -NessieSpace.s16)
    }
    Specimen("NessieSheetScaffold · nessieSheet", "A short task that returns here. Close, or Cancel and one action.") {
      Frame(height: 230) {
        NessieSheetScaffold("Ticket details", subtitle: "Read only", onClose: noop) {
          NessieSection(style: .plain) {
            NessieValueRow("Owner", value: "Ana Novak")
            NessieValueRow("Created", value: "2 Dec")
          }
        }
      }
      .padding(.horizontal, -NessieSpace.s16)
      Frame(height: 230) {
        NessieSheetScaffold("Rename client", confirm: NessieSheetAction("Save") {}, onClose: noop) {
          NessieFormField("Name", isRequired: true) { NessieTextField("Client name", text: $name) }
            .padding(.horizontal, NessieSpace.s16)
        }
      }
      .padding(.horizontal, -NessieSpace.s16)
    }
    Specimen("NessieAttachmentPreview", "The full image or active PDF page.", bleeds: true) {
      Frame(height: 230) { AttachmentExample() }
    }
    Specimen(
      "NessieEmailCanvas", "An email in its own colours, phone or wide. Tap a block to change it; hold it to drag.",
      bleeds: true) {
      EmailCanvasExample()
    }
    Specimen("NessieEmailThumbnail", "A small drawing of an email for a list or a chooser.") { EmailThumbnailExample() }
    Specimen("NessieSelectSheet", "Picks from a long list, with search past eight choices.") {
      Frame(height: 280) {
        NessieSelectSheet("Owner", options: people, selection: $owner, emptyTitle: "No one matches", onClose: {})
      }
      .padding(.horizontal, -NessieSpace.s16)
    }
    Specimen("nessieConfirm · nessieActions", "The system’s dialogs. See the “Sheets and dialogs” example.") {
      Text("Confirm names the act (“Delete ticket”), never “OK”.").nessieText(.label, .inkMuted)
    }
  }
}

struct ConversationPage: View {
  @State private var selection = "invoices"
  @State private var draft = ""
  @State private var reply = "On it. I’ll send the split invoice today."

  private var menu: [[NessieMenuItem]] {
    [[NessieMenuItem("Reply in thread", icon: .reply) {}, NessieMenuItem("Copy text", icon: .copy) {}]]
  }

  var body: some View {
    Specimen("NessieConversationRow", "Select a conversation to highlight it.", bleeds: true) {
      NessieSection(style: .plain) {
        NessieConversationRow(
          "Daily invoices", preview: "Checking payments", time: "09:44", unreadCount: 124,
          sourceIcon: .calendarClock, sourceLabel: "Schedule", isSelected: selection == "invoices",
          runningLabel: "Running", unreadLabel: "124 unread"
        ) { selection = "invoices" }
        NessieConversationRow(
          "Brightwater", preview: "Couldn’t open the attachment.", time: "09:31",
          sourceIcon: .checklist, sourceLabel: "Project", isSelected: selection == "project", failedLabel: "Failed"
        ) { selection = "project" }
        NessieConversationRow(
          "Purchase order", preview: "I’ve attached it to the ticket.", time: "Mon", isSelected: selection == "order"
        ) { selection = "order" }
      }
    }
    Specimen("NessieTranscriptDivider", bleeds: true) {
      NessieTranscriptDivider("Yesterday")
      NessieTranscriptDivider("New messages", mark: .unread)
    }
    Specimen("NessieMessageRow", "Who, when, what. The body is the caller’s; the rest never varies.", bleeds: true) {
      NessieMessageRow(
        author: "Ana Novak", time: "09:41", avatar: NessieAvatar(name: "Ana Novak"),
        text: "Can we split the Brightwater invoice across two cost centres?", menu: menu, onAuthor: {})
      NessieMessageRow(
        author: "Billing agent", time: "09:42", avatar: NessieAvatar(name: "Billing agent", icon: .bot, shape: .tile),
        text: "Yes. I’ve drafted both invoices; they need your approval before I send them.", tag: "Agent",
        note: "edited", reactions: [NessieReaction("👍", count: 2, isMine: true), NessieReaction("🎉", count: 1)],
        menu: menu)
      NessieMessageRow(
        author: "Ben Okoro", time: "09:44", avatar: NessieAvatar(name: "Ben Okoro"), tag: nil, isHighlighted: true
      ) {
        VStack(alignment: .leading, spacing: NessieSpace.s8) {
          Text("Here is the purchase order.").nessieText(.body, .ink)
          NessieAttachmentPill(name: "PO-7731.pdf", detail: "64 KB", icon: .fileText, action: {})
        }
      }
      NessieMessageRow(
        author: "You", time: "09:45", avatar: NessieAvatar(name: "Dana Petrova"), text: "Thanks both.", state: .sending)
      NessieMessageRow(
        author: "You", time: "09:45", avatar: NessieAvatar(name: "Dana Petrova"), text: "Approve them, please.",
        state: .failed("Not sent. You’re offline."), onRetry: {})
    }
    Specimen("NessieBubble", "What a message says, where two or three talk rather than a team.") {
      VStack(spacing: NessieSpace.s8) {
        NessieBubble(isMine: false) { Text("Swimming starts at four on Thursday.").nessieText(.body) }
          .frame(maxWidth: .infinity, alignment: .leading)
        NessieBubble(isMine: true) { Text("I’ll take them.").nessieText(.body) }
          .frame(maxWidth: .infinity, alignment: .trailing)
      }
    }
    Specimen("NessieReactionChip") {
      Flow {
        NessieReactionChip(NessieReaction("👍", count: 4, isMine: true)) {}
        NessieReactionChip(NessieReaction("❤️", count: 1), isDisabled: true) {}
      }
    }
    Specimen("NessieReplySummary", "Opens the replies to a message.") {
      NessieReplySummary(
        "3 replies", detail: "Last reply 2 h ago", unread: 2, names: ["Ana Novak", "Ben Okoro"],
        unreadLabel: "2 unread") {}
      NessieReplySummary("1 reply") {}
    }
    Specimen("NessieComposer", "Pinned with nessieBottomBar. One action before the field, Send after it.") {
      NessieComposer(
        text: $draft, placeholder: "Message #finance", leading: NessieBarAction(.plusCircle, label: "Add") {},
        trailing: NessieBarAction(.microphone, label: "Dictate") {}, onSend: {})
      NessieComposer(
        text: $reply, placeholder: "Message #finance", leading: NessieBarAction(.plusCircle, label: "Add") {},
        onSend: noop
      ) {
        NessieAttachmentPill(name: "split-invoice.pdf", detail: "120 KB", icon: .fileText, onRemove: {})
      }
      NessieComposer(text: $reply, placeholder: "Message #finance", isBusy: true, onSend: {})
    }
  }
}
