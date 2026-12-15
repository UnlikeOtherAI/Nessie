import QuickLook
import SwiftUI
import UIKit

private struct MailQuickLookPreviewItem: Identifiable {
  let id = UUID()
  let url: URL
  let folder: URL
}

private struct MailQuickLookSheet: UIViewControllerRepresentable {
  let url: URL

  final class Coordinator: NSObject, QLPreviewControllerDataSource {
    let url: URL
    init(url: URL) { self.url = url }
    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
      url as NSURL
    }
  }

  func makeCoordinator() -> Coordinator { Coordinator(url: url) }

  func makeUIViewController(context: Context) -> QLPreviewController {
    let controller = QLPreviewController()
    controller.dataSource = context.coordinator
    return controller
  }

  func updateUIViewController(_ uiViewController: QLPreviewController, context: Context) {}
}

private struct MailShareSheetPayload: Identifiable {
  let id = UUID()
  let url: URL
  let folder: URL
}

private struct MailActivityShareSheet: UIViewControllerRepresentable {
  let url: URL
  let onComplete: () -> Void

  func makeUIViewController(context: Context) -> UIActivityViewController {
    let controller = UIActivityViewController(activityItems: [url], applicationActivities: nil)
    controller.completionWithItemsHandler = { _, _, _, _ in onComplete() }
    if let popover = controller.popoverPresentationController {
      let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first
      let keyWindow = scene?.windows.first(where: \.isKeyWindow)
      if let rootView = keyWindow?.rootViewController?.view {
        popover.sourceView = rootView
        popover.sourceRect = CGRect(x: rootView.bounds.midX, y: rootView.bounds.maxY - 80, width: 1, height: 1)
        popover.permittedArrowDirections = []
      }
    }
    return controller
  }

  func updateUIViewController(_ uiViewController: UIActivityViewController, context: Context) {}
}

struct NativeMailThreadView: View {
  enum BridgeSheet: Identifiable {
    case saveToDocs(message: MailMessageItem, attachment: MailAttachmentItem)
    case createTicket(latestMessage: MailMessageItem?)
    case sendToFinance(message: MailMessageItem, attachment: MailAttachmentItem)
    case shareInChannel(latestMessage: MailMessageItem?)
    case askAgent(latestMessage: MailMessageItem?)
    case moveFolder

    var id: String {
      switch self {
      case .saveToDocs(let msg, let att): return "save:\(msg.id):\(att.index)"
      case .createTicket: return "ticket"
      case .sendToFinance(let msg, let att): return "finance:\(msg.id):\(att.index)"
      case .shareInChannel: return "share"
      case .askAgent: return "agent"
      case .moveFolder: return "move"
      }
    }
  }

  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  @StateObject private var store: MailThreadStore

  let navigate: (String) -> Void
  let openCompose: (ChatPath.MailComposeRouteTarget) -> Void
  let bar: ChatPageBar?
  var onArchivedOrTrashed: (() -> Void)?

  @State private var expandedMessageIDs: Set<String> = []
  @State private var expandedEnvelopeIDs: Set<String> = []
  @State private var allowedRemoteMessageIDs: Set<String> = []
  @State private var lightPaperMessageIDs: Set<String> = []
  @State private var flagged = false
  @State private var quickLookItem: MailQuickLookPreviewItem?
  @State private var sharePayload: MailShareSheetPayload?
  @State private var busyAttachmentID: String?
  @State private var attachmentError: String?
  @State private var bridgeSheet: BridgeSheet?
  @State private var noticeMessage: String?

  init(
    api: ChatAPI,
    accountRef: ChatPath.MailAccountRouteRef,
    threadID: String,
    folder: String?,
    bar: ChatPageBar? = nil,
    navigate: @escaping (String) -> Void,
    openCompose: @escaping (ChatPath.MailComposeRouteTarget) -> Void,
    onArchivedOrTrashed: (() -> Void)? = nil
  ) {
    _store = StateObject(wrappedValue: MailThreadStore(api: api, accountRef: accountRef, threadID: threadID, folder: folder))
    self.bar = bar
    self.navigate = navigate
    self.openCompose = openCompose
    self.onArchivedOrTrashed = onArchivedOrTrashed
  }

  private var subjectTitle: String {
    let raw = store.conversation?.messages.last?.subject ?? ""
    return raw.isEmpty ? L("Mail") : raw
  }

  private var latestMessage: MailMessageItem? {
    store.conversation?.messages.last
  }

  private var firstFinanceEligible: (message: MailMessageItem, attachment: MailAttachmentItem)? {
    for msg in (store.conversation?.messages ?? []).reversed() {
      if let att = msg.attachments.first(where: \.isFinanceEligible) {
        return (msg, att)
      }
    }
    return nil
  }

  private var isPersonalAccount: Bool {
    store.account?.isPersonal == true
  }

  var body: some View {
    VStack(spacing: 0) {
      if store.loading && store.conversation == nil {
        ProgressView()
          .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else if let error = store.error, store.conversation == nil {
        ContentUnavailableView {
          Label(L("Conversation could not load"), systemImage: "exclamationmark.triangle")
        } description: {
          Text(error)
        } actions: {
          Button(L("Try again")) { Task { await store.load(force: true) } }
            .buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      } else if let conversation = store.conversation {
        ScrollView {
          LazyVStack(alignment: .leading, spacing: 12) {
            threadHeader(conversation)
            if let noticeMessage {
              Text(noticeMessage)
                .font(.caption.weight(.medium))
                .foregroundStyle(palette.contentAccent)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(palette.contentSelection, in: RoundedRectangle(cornerRadius: 8))
            }
            if let error = store.error {
              Text(error)
                .font(.caption)
                .foregroundStyle(palette.danger)
            }
            if let attachmentError {
              Text(attachmentError)
                .font(.caption)
                .foregroundStyle(palette.danger)
            }
            ForEach(conversation.messages) { msg in
              messageCard(msg, isLast: msg.id == conversation.messages.last?.id)
            }
            if conversation.earlierMessagesMayExist {
              Text(L("Earlier messages may exist in your mailbox."))
                .font(.caption)
                .foregroundStyle(palette.textMuted)
                .padding(.vertical, 4)
            }
          }
          .padding(.horizontal, 14)
          .padding(.vertical, 12)
        }
        .refreshable { await store.load(force: true) }
        bottomToolbar
      }
    }
    .background(palette.surface)
    .foregroundStyle(palette.text)
    .navigationTitle(subjectTitle)
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      ToolbarItemGroup(placement: .topBarTrailing) {
        if let latest = latestMessage {
          Button {
            compose(mode: "reply", message: latest)
          } label: {
            Image(systemName: "arrowshape.turn.up.left")
          }
          .accessibilityLabel(L("Reply"))
          .accessibilityIdentifier("nessie.native.mail.reply")
        }
        moreMenu
      }
    }
    .task {
      await store.load()
      syncInitialExpandedMessages()
    }
    .sheet(item: $quickLookItem, onDismiss: {
      if let folder = quickLookItem?.folder { try? FileManager.default.removeItem(at: folder) }
    }) { item in
      NavigationStack {
        MailQuickLookSheet(url: item.url)
          .ignoresSafeArea(edges: .bottom)
          .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
              Button(L("Done")) {
                try? FileManager.default.removeItem(at: item.folder)
                quickLookItem = nil
              }
            }
          }
      }
      .tint(palette.link)
    }
    .sheet(item: $sharePayload, onDismiss: {
      if let folder = sharePayload?.folder { try? FileManager.default.removeItem(at: folder) }
    }) { payload in
      MailActivityShareSheet(url: payload.url) {
        try? FileManager.default.removeItem(at: payload.folder)
        sharePayload = nil
      }
    }
    .sheet(item: $bridgeSheet) { sheet in
      switch sheet {
      case .saveToDocs(let message, let attachment):
        SaveToDocumentsSheet(
          api: store.api,
          accountRef: store.accountRef,
          threadID: store.threadID,
          folder: store.folder,
          messageID: message.id,
          attachment: attachment,
          isPersonalMailbox: isPersonalAccount
        ) { savedTitle in
          noticeMessage = String(format: L("Saved %@ to Nessie Documents."), savedTitle)
        }
        .environmentObject(palette)
      case .createTicket(let latest):
        CreateTicketFromMailSheet(
          api: store.api,
          accountRef: store.accountRef,
          threadID: store.threadID,
          folder: store.folder,
          defaultTitle: latest?.subject ?? "",
          hasAttachments: (store.conversation?.messages.contains { !$0.attachments.isEmpty }) == true,
          isPersonalMailbox: isPersonalAccount
        ) { taskTitle in
          noticeMessage = String(format: L("Created ticket %@."), taskTitle)
        }
        .environmentObject(palette)
      case .sendToFinance(let message, let attachment):
        SendToFinanceSheet(
          api: store.api,
          accountRef: store.accountRef,
          threadID: store.threadID,
          folder: store.folder,
          messageID: message.id,
          attachment: attachment,
          isPersonalMailbox: isPersonalAccount
        ) { receiptPath in
          noticeMessage = L("Sent attachment to Finance.")
          if !receiptPath.isEmpty { navigate(receiptPath) }
        }
        .environmentObject(palette)
      case .shareInChannel:
        ShareMailInChannelSheet(
          api: store.api,
          accountRef: store.accountRef,
          threadID: store.threadID,
          folder: store.folder,
          subject: subjectTitle,
          isPersonalMailbox: isPersonalAccount
        ) { messagePath in
          noticeMessage = L("Shared email in channel.")
          if !messagePath.isEmpty { navigate(messagePath) }
        }
        .environmentObject(palette)
      case .askAgent:
        AskMailAgentSheet(
          api: store.api,
          accountRef: store.accountRef,
          threadID: store.threadID,
          folder: store.folder,
          subject: subjectTitle,
          isPersonalMailbox: isPersonalAccount
        ) { agentChatPath in
          navigate(agentChatPath)
        }
        .environmentObject(palette)
      case .moveFolder:
        MailThreadMoveSheet(folders: store.folders, currentFolder: store.folder) { targetFolder in
          bridgeSheet = nil
          Task {
            if await store.organise(action: "move", targetFolder: targetFolder) {
              finishRemoval()
            }
          }
        }
        .environmentObject(palette)
      }
    }
  }

  private func threadHeader(_ conversation: MailConversationItem) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(subjectTitle)
        .font(.title3.bold())
        .foregroundStyle(palette.text)
        .textSelection(.enabled)
      HStack(spacing: 6) {
        if let account = store.account {
          Label(account.displayLabel, systemImage: "envelope")
            .font(.caption)
            .foregroundStyle(palette.textMuted)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(palette.controlSurface, in: Capsule())
        }
        if isPersonalAccount {
          Label(L("Only you"), systemImage: "lock")
            .font(.caption.weight(.medium))
            .foregroundStyle(palette.textMuted)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(palette.controlSurface, in: Capsule())
        }
        if let folder = store.folder, !folder.isEmpty {
          Text(folder)
            .font(.caption)
            .foregroundStyle(palette.textMuted)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(palette.controlSurface, in: Capsule())
        }
      }
    }
  }

  private func messageCard(_ message: MailMessageItem, isLast: Bool) -> some View {
    let expanded = expandedMessageIDs.contains(message.id) || isLast
    let envelopeOpen = expandedEnvelopeIDs.contains(message.id)
    let impersonated = MailAddressParser.isPotentialImpersonation(
      senderName: message.senderName,
      senderEmail: message.senderEmail,
      teamUsers: store.teamUsers
    )

    return VStack(alignment: .leading, spacing: 10) {
      Button {
        withAnimation(.easeInOut(duration: 0.2)) {
          if expandedMessageIDs.contains(message.id) {
            expandedMessageIDs.remove(message.id)
          } else {
            expandedMessageIDs.insert(message.id)
          }
        }
      } label: {
        HStack(alignment: .top, spacing: 10) {
          ChatAvatar(
            name: message.senderName,
            photo: "",
            size: 32,
            background: palette.surface,
            foreground: palette.text,
            round: true
          )
          VStack(alignment: .leading, spacing: 2) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
              Text(message.senderName)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(palette.text)
                .lineLimit(1)
              Spacer(minLength: 6)
              Text(MailDateFormatting.tabular(message.receivedAt))
                .font(.caption)
                .foregroundStyle(palette.textMuted)
            }
            if !expanded {
              Text(MailAddressParser.cleanSnippet(message.body))
                .font(.caption)
                .foregroundStyle(palette.textMuted)
                .lineLimit(1)
            } else if !message.to.isEmpty {
              Text(L("To") + ": " + message.to.joined(separator: ", "))
                .font(.caption)
                .foregroundStyle(palette.textMuted)
                .lineLimit(1)
            }
          }
        }
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)

      if impersonated {
        HStack(spacing: 6) {
          Image(systemName: "exclamationmark.triangle.fill")
          Text(L("External sender") + (message.senderEmail.map { " · \($0)" } ?? ""))
        }
        .font(.caption.weight(.medium))
        .foregroundStyle(palette.warning)
        .padding(.horizontal, 8)
        .padding(.vertical, 5)
        .background(palette.warning.opacity(0.14), in: RoundedRectangle(cornerRadius: 8))
      }

      if expanded {
        HStack(spacing: 12) {
          Button {
            withAnimation(.easeInOut(duration: 0.15)) {
              if envelopeOpen { expandedEnvelopeIDs.remove(message.id) } else { expandedEnvelopeIDs.insert(message.id) }
            }
          } label: {
            Label(L(envelopeOpen ? "Hide details" : "Details"), systemImage: envelopeOpen ? "chevron.up" : "chevron.down")
              .font(.caption.weight(.medium))
              .foregroundStyle(palette.link)
          }
          .buttonStyle(.plain)

          Spacer()

          if palette.contentScheme == .dark && message.bodyFormat == "html" {
            let lightOn = lightPaperMessageIDs.contains(message.id)
            Button {
              if lightOn { lightPaperMessageIDs.remove(message.id) } else { lightPaperMessageIDs.insert(message.id) }
            } label: {
              Image(systemName: lightOn ? "moon.fill" : "sun.max")
                .font(.caption)
                .foregroundStyle(palette.textMuted)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L("Toggle light paper"))
          }
        }

        if envelopeOpen {
          VStack(alignment: .leading, spacing: 3) {
            if let fromRaw = message.fromRaw { envelopeRow(L("From"), fromRaw) }
            if !message.to.isEmpty { envelopeRow(L("To"), message.to.joined(separator: ", ")) }
            if !message.cc.isEmpty { envelopeRow(L("Cc"), message.cc.joined(separator: ", ")) }
            if let replyTo = message.replyTo { envelopeRow(L("Reply-To"), replyTo) }
            if let arrived = message.arrivedAt ?? message.receivedAt {
              envelopeRow(L("Date"), MailDateFormatting.full(arrived))
            }
          }
          .padding(8)
          .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
        }

        if let report = message.deliveryReport {
          deliveryReportBanner(report, message: message)
        }

        if let invite = message.calendarInvite {
          calendarInviteBanner(invite, message: message)
        }

        if message.blockedRemoteContent && !allowedRemoteMessageIDs.contains(message.id) {
          HStack(spacing: 8) {
            Image(systemName: "hand.raised.shield.fill")
              .foregroundStyle(palette.warning)
            Text(L("Remote images were blocked to protect your privacy."))
              .font(.caption)
              .foregroundStyle(palette.text)
            Spacer(minLength: 4)
            Button(L("Load Remote Images")) {
              allowedRemoteMessageIDs.insert(message.id)
            }
            .font(.caption.weight(.semibold))
            .buttonStyle(.bordered)
          }
          .padding(8)
          .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
        }

        if message.bodyFormat == "html" {
          MailHTMLMessageView(
            html: message.body,
            allowRemoteImages: !message.blockedRemoteContent || allowedRemoteMessageIDs.contains(message.id),
            lightPaperOverride: lightPaperMessageIDs.contains(message.id)
          ) { to, subject, body in
            openCompose(ChatPath.MailComposeRouteTarget(
              account: store.accountRef,
              folder: store.folder,
              to: to,
              subject: subject,
              body: body
            ))
          }
        } else {
          MailPlainTextMessageView(text: message.body)
        }

        if !message.attachments.isEmpty {
          attachmentShelf(for: message)
        }
      }
    }
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12))
    .overlay(RoundedRectangle(cornerRadius: 12).stroke(palette.divider, lineWidth: 1))
  }

  private func envelopeRow(_ label: String, _ value: String) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 6) {
      Text(label)
        .font(.caption.weight(.semibold))
        .foregroundStyle(palette.textMuted)
        .frame(width: 64, alignment: .leading)
      Text(value)
        .font(.caption)
        .foregroundStyle(palette.text)
        .textSelection(.enabled)
    }
  }

  private func deliveryReportBanner(_ report: MailDeliveryReportItem, message: MailMessageItem) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack(spacing: 6) {
        Image(systemName: "exclamationmark.octagon.fill").foregroundStyle(palette.danger)
        Text(L("Delivery failed"))
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(palette.danger)
        if let status = report.status {
          Text(status).font(.caption).foregroundStyle(palette.textMuted)
        }
      }
      if let recipient = report.finalRecipient {
        Text(L("Recipient") + ": " + recipient)
          .font(.caption)
          .foregroundStyle(palette.text)
      }
      if let diagnostic = report.diagnostic {
        Text(diagnostic)
          .font(.caption)
          .foregroundStyle(palette.textMuted)
      }
      Button(L("Edit & Resend")) {
        openCompose(ChatPath.MailComposeRouteTarget(
          account: store.accountRef,
          folder: store.folder,
          threadID: store.threadID,
          mode: "new",
          to: report.finalRecipient ?? message.to.first,
          subject: message.subject,
          body: MailAddressParser.cleanSnippet(message.body)
        ))
      }
      .font(.caption.weight(.semibold))
      .buttonStyle(.bordered)
    }
    .padding(10)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.danger.opacity(0.10), in: RoundedRectangle(cornerRadius: 8))
  }

  private func calendarInviteBanner(_ invite: MailCalendarInviteItem, message: MailMessageItem) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack(spacing: 6) {
        Image(systemName: "calendar").foregroundStyle(palette.contentAccent)
        Text(invite.summary.isEmpty ? L("Calendar invitation") : invite.summary)
          .font(.subheadline.weight(.semibold))
        Spacer()
        Text(localizedRSVPStatus(invite.status))
          .font(.caption2.weight(.semibold))
          .padding(.horizontal, 8)
          .padding(.vertical, 2)
          .background(palette.controlSurface, in: Capsule())
      }
      Text(MailDateFormatting.full(invite.startsAt)
        + (invite.endsAt.map { " – " + MailDateFormatting.full($0) } ?? ""))
        .font(.caption)
        .foregroundStyle(palette.text)
      if let location = invite.location, !location.isEmpty {
        Label(location, systemImage: "mappin.and.ellipse")
          .font(.caption)
          .foregroundStyle(palette.textMuted)
      }
      if let organizer = invite.organizer, !organizer.isEmpty {
        Label(organizer, systemImage: "person")
          .font(.caption)
          .foregroundStyle(palette.textMuted)
      }
      if let result = store.rsvpResult, result.messageID == message.id, !result.conflicts.isEmpty {
        VStack(alignment: .leading, spacing: 2) {
          Text(L("Calendar conflicts"))
            .font(.caption.weight(.semibold))
            .foregroundStyle(palette.warning)
          ForEach(result.conflicts) { conflict in
            Text("• \(conflict.title) (\(MailDateFormatting.tabular(conflict.start)))")
              .font(.caption2)
              .foregroundStyle(palette.textMuted)
          }
        }
      }
      if let rsvpError = store.rsvpError {
        Text(rsvpError)
          .font(.caption)
          .foregroundStyle(palette.danger)
      }
      HStack(spacing: 8) {
        rsvpButton(L("Accept"), response: "accept", active: invite.status == "accepted", message: message, invite: invite)
        rsvpButton(L("Tentative"), response: "tentative", active: invite.status == "tentative", message: message, invite: invite)
        rsvpButton(L("Decline"), response: "decline", active: invite.status == "declined", message: message, invite: invite)
      }
      .disabled(store.busyRSVP)
    }
    .padding(10)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
    .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.divider, lineWidth: 1))
  }

  private func rsvpButton(
    _ title: String,
    response: String,
    active: Bool,
    message: MailMessageItem,
    invite: MailCalendarInviteItem
  ) -> some View {
    Button {
      Task { await store.respondToInvite(messageID: message.id, inviteUID: invite.uid, response: response) }
    } label: {
      Text(title)
        .font(.caption.weight(.semibold))
        .foregroundStyle(active ? palette.contentOnAccent : palette.text)
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(active ? palette.contentAccent : palette.controlSurface, in: Capsule())
    }
    .buttonStyle(.plain)
  }

  private func localizedRSVPStatus(_ status: String) -> String {
    switch status {
    case "accepted": return L("Accepted")
    case "tentative": return L("Tentative")
    case "declined": return L("Declined")
    default: return L("Needs response")
    }
  }

  private func attachmentShelf(for message: MailMessageItem) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      HStack {
        Text(L("Attachments"))
          .font(.caption.weight(.semibold))
          .foregroundStyle(palette.textMuted)
        Spacer()
        if message.attachments.count > 1 {
          Button {
            Task { await downloadZip(for: message) }
          } label: {
            Label(L("Download All (.zip)"), systemImage: "doc.zipper")
              .font(.caption.weight(.semibold))
              .foregroundStyle(palette.link)
          }
          .disabled(busyAttachmentID != nil)
        }
      }
      ForEach(message.attachments) { attachment in
        HStack(spacing: 8) {
          Button {
            Task { await openQuickLook(message: message, attachment: attachment) }
          } label: {
            HStack(spacing: 8) {
              Image(systemName: symbol(for: attachment.contentType))
                .foregroundStyle(palette.link)
              VStack(alignment: .leading, spacing: 1) {
                Text(attachment.filename)
                  .font(.caption.weight(.medium))
                  .foregroundStyle(palette.text)
                  .lineLimit(1)
                Text(MailDateFormatting.byteCount(attachment.sizeBytes))
                  .font(.caption2)
                  .foregroundStyle(palette.textMuted)
              }
              Spacer(minLength: 4)
              if busyAttachmentID == "\(message.id):\(attachment.index)" {
                ProgressView().controlSize(.small)
              }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 7)
            .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
            .contentShape(Rectangle())
          }
          .buttonStyle(.plain)
          .disabled(busyAttachmentID != nil)
          .accessibilityIdentifier("nessie.native.mail.attachment.\(attachment.index)")

          Menu {
            Button {
              Task { await openQuickLook(message: message, attachment: attachment) }
            } label: {
              Label(L("Quick Look"), systemImage: "eye")
            }
            Button {
              bridgeSheet = .saveToDocs(message: message, attachment: attachment)
            } label: {
              Label(L("Save to Nessie Documents"), systemImage: "doc.badge.plus")
            }
            if attachment.isFinanceEligible {
              Button {
                bridgeSheet = .sendToFinance(message: message, attachment: attachment)
              } label: {
                Label(L("Send to Finance"), systemImage: "building.columns")
              }
            }
            Button {
              Task { await shareAttachment(message: message, attachment: attachment) }
            } label: {
              Label(L("Share"), systemImage: "square.and.arrow.up")
            }
          } label: {
            Image(systemName: "ellipsis.circle")
              .font(.body)
              .foregroundStyle(palette.textMuted)
              .frame(width: 32, height: 32)
          }
        }
      }
    }
    .padding(.top, 4)
  }

  private var bottomToolbar: some View {
    VStack(spacing: 0) {
      Divider().overlay(palette.divider)
      HStack(spacing: 8) {
        if let latest = latestMessage {
          toolbarButton(L("Reply"), systemImage: "arrowshape.turn.up.left") {
            compose(mode: "reply", message: latest)
          }
          if latest.to.count + latest.cc.count > 1 {
            toolbarButton(L("Reply All"), systemImage: "arrowshape.turn.up.left.2") {
              compose(mode: "replyAll", message: latest)
            }
          }
          toolbarButton(L("Forward"), systemImage: "arrowshape.turn.up.right") {
            compose(mode: "forward", message: latest)
          }
        }
        toolbarButton(L("Archive"), systemImage: "archivebox") {
          Task {
            if await store.organise(action: "archive") { finishRemoval() }
          }
        }
        toolbarButton(L("Trash"), systemImage: "trash", destructive: true) {
          Task {
            if await store.organise(action: "trash") { finishRemoval() }
          }
        }
      }
      .padding(.horizontal, 12)
      .padding(.vertical, 8)
      StackBottomClearance()
    }
    .background(palette.controlSurface)
  }

  private func toolbarButton(_ title: String, systemImage: String, destructive: Bool = false, action: @escaping () -> Void) -> some View {
    Button(role: destructive ? .destructive : nil, action: action) {
      VStack(spacing: 3) {
        Image(systemName: systemImage).font(.body)
        Text(title).font(.caption2).lineLimit(1)
      }
      .frame(maxWidth: .infinity, minHeight: 40)
    }
    .buttonStyle(.plain)
    .foregroundStyle(destructive ? palette.danger : palette.text)
  }

  private var moreMenu: some View {
    Menu {
      Button {
        bridgeSheet = .createTicket(latestMessage: latestMessage)
      } label: {
        Label(L("Create Project Ticket"), systemImage: "checklist")
      }
      if let financeTarget = firstFinanceEligible {
        Button {
          bridgeSheet = .sendToFinance(message: financeTarget.message, attachment: financeTarget.attachment)
        } label: {
          Label(L("Send to Finance"), systemImage: "building.columns")
        }
      }
      Button {
        bridgeSheet = .shareInChannel(latestMessage: latestMessage)
      } label: {
        Label(L("Share in Channel"), systemImage: "number")
      }
      Button {
        bridgeSheet = .askAgent(latestMessage: latestMessage)
      } label: {
        Label(L("Ask Agent"), systemImage: "sparkles")
      }
      Divider()
      Button {
        Task {
          let next = !flagged
          if await store.organise(action: next ? "flag" : "unflag") {
            flagged = next
          }
        }
      } label: {
        Label(L(flagged ? "Unflag" : "Flag"), systemImage: flagged ? "flag.slash" : "flag")
      }
      Button {
        bridgeSheet = .moveFolder
      } label: {
        Label(L("Move to…"), systemImage: "folder")
      }
      Button {
        Task {
          if await store.organise(action: "mark_unread") { finishRemoval() }
        }
      } label: {
        Label(L("Mark unread"), systemImage: "envelope.badge")
      }
    } label: {
      Image(systemName: "ellipsis.circle")
    }
    .accessibilityLabel(L("More actions"))
  }

  private func syncInitialExpandedMessages() {
    guard let messages = store.conversation?.messages, let last = messages.last else { return }
    expandedMessageIDs.insert(last.id)
  }

  private func compose(mode: String, message: MailMessageItem) {
    openCompose(ChatPath.MailComposeRouteTarget(
      account: store.accountRef,
      folder: store.folder,
      threadID: store.threadID,
      replyMessageID: message.id,
      mode: mode
    ))
  }

  private func finishRemoval() {
    if let onArchivedOrTrashed {
      onArchivedOrTrashed()
    } else {
      dismiss()
    }
  }

  private func attachmentEndpoint(message: MailMessageItem, attachment: MailAttachmentItem) -> String {
    if let path = attachment.downloadPath, !path.isEmpty { return path }
    let src = encodedSegment(store.accountRef.source)
    let acc = encodedSegment(store.accountRef.accountID)
    let th = encodedSegment(store.threadID)
    let msg = encodedSegment(message.id)
    var base = "/api/v1/comms/mail/accounts/\(src)/\(acc)/threads/\(th)/messages/\(msg)/attachments/\(attachment.index)"
    if let folder = store.folder, !folder.isEmpty,
       let q = folder.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&=+?#"))) {
      base += "?folder=" + q
    }
    return base
  }

  private func downloadToTemporaryFolder(path: String, filename: String) async throws -> (url: URL, folder: URL) {
    let bytes = try await store.api.bytes(path)
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let safeName = (filename as NSString).lastPathComponent
    let clean = safeName.isEmpty || safeName == "." || safeName == ".." ? "attachment" : safeName
    let fileURL = folder.appendingPathComponent(clean)
    try bytes.write(to: fileURL, options: [.atomic, .completeFileProtection])
    return (fileURL, folder)
  }

  private func openQuickLook(message: MailMessageItem, attachment: MailAttachmentItem) async {
    let key = "\(message.id):\(attachment.index)"
    guard busyAttachmentID == nil else { return }
    busyAttachmentID = key
    attachmentError = nil
    defer { busyAttachmentID = nil }
    do {
      let result = try await downloadToTemporaryFolder(
        path: attachmentEndpoint(message: message, attachment: attachment),
        filename: attachment.filename
      )
      quickLookItem = MailQuickLookPreviewItem(url: result.url, folder: result.folder)
    } catch {
      attachmentError = error.localizedDescription
    }
  }

  private func shareAttachment(message: MailMessageItem, attachment: MailAttachmentItem) async {
    let key = "\(message.id):\(attachment.index)"
    guard busyAttachmentID == nil else { return }
    busyAttachmentID = key
    attachmentError = nil
    defer { busyAttachmentID = nil }
    do {
      let result = try await downloadToTemporaryFolder(
        path: attachmentEndpoint(message: message, attachment: attachment),
        filename: attachment.filename
      )
      sharePayload = MailShareSheetPayload(url: result.url, folder: result.folder)
    } catch {
      attachmentError = error.localizedDescription
    }
  }

  private func downloadZip(for message: MailMessageItem) async {
    guard busyAttachmentID == nil else { return }
    busyAttachmentID = "\(message.id):zip"
    attachmentError = nil
    defer { busyAttachmentID = nil }
    let src = encodedSegment(store.accountRef.source)
    let acc = encodedSegment(store.accountRef.accountID)
    let th = encodedSegment(store.threadID)
    let msg = encodedSegment(message.id)
    var zipPath = message.downloadZipPath
      ?? "/api/v1/comms/mail/accounts/\(src)/\(acc)/threads/\(th)/messages/\(msg)/attachments.zip"
    if message.downloadZipPath == nil, let folder = store.folder, !folder.isEmpty,
       let q = folder.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&=+?#"))) {
      zipPath += "?folder=" + q
    }
    do {
      let result = try await downloadToTemporaryFolder(path: zipPath, filename: "attachments.zip")
      sharePayload = MailShareSheetPayload(url: result.url, folder: result.folder)
    } catch {
      attachmentError = error.localizedDescription
    }
  }

  private func encodedSegment(_ value: String) -> String {
    ChatPath.encodedRouteSegment(value)
  }

  private func symbol(for mime: String) -> String {
    let lower = mime.lowercased()
    if lower.hasPrefix("image/") { return "photo" }
    if lower == "application/pdf" { return "doc.richtext" }
    if lower.contains("zip") || lower.contains("archive") { return "doc.zipper" }
    if lower.contains("spreadsheet") || lower.contains("csv") { return "tablecells" }
    return "paperclip"
  }
}

private struct MailThreadMoveSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let folders: [MailFolderItem]
  let currentFolder: String?
  let onSelect: (String) -> Void

  var body: some View {
    NavigationStack {
      List {
        ForEach(folders.filter(\.selectable)) { folder in
          Button {
            onSelect(folder.id)
          } label: {
            HStack {
              Label(folder.localizedTitle, systemImage: folder.sfSymbol)
              Spacer()
              if folder.id == currentFolder {
                Image(systemName: "checkmark").foregroundStyle(palette.textMuted)
              }
            }
          }
          .listRowBackground(palette.surface)
        }
      }
      .scrollContentBackground(.hidden)
      .background(palette.groupedSurface)
      .foregroundStyle(palette.text)
      .navigationTitle(L("Move to…"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) { dismiss() }
        }
      }
    }
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
  }
}
