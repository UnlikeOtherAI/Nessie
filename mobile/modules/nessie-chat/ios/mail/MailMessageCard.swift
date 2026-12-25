import NessieUI
import SwiftUI

/// What can be done with one message of a conversation.
struct MailMessageActions {
  let reply: (MailMessageItem, _ mode: String) -> Void
  let write: (_ to: String, _ subject: String?, _ body: String?) -> Void
  let resend: (MailMessageItem) -> Void
  let save: (MailMessageItem, MailAttachmentItem) -> Void
  let sendToFinance: (MailMessageItem, MailAttachmentItem) -> Void
}

/// One message as it is read: who wrote it and to whom, what it says, what came with it, and the answers to it.
struct MailMessageCard: View {
  @Environment(\.colorScheme) private var scheme
  let message: MailMessageItem
  let source: MailBridgeSource
  let isOwn: Bool
  let isExternal: Bool
  let answersMore: Bool
  @ObservedObject var files: MailFileReader
  let actions: MailMessageActions
  @State private var detailed = false
  @State private var showsImages = false
  @State private var lightPaper = false

  /// Remote pictures tell the sender the email was opened. The person's own email has nobody to tell.
  private var loadsImages: Bool { isOwn || showsImages || !message.blockedRemoteContent }
  private var isHTML: Bool { message.bodyFormat == "html" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      header
      if let report = message.deliveryReport { MailDeliveryReport(report: report) { actions.resend(message) } }
      if let invite = message.calendarInvite {
        MailInviteCard(source: source, messageID: message.id, invite: invite)
      }
      if !loadsImages {
        NessieNotice(mailText("mail.remoteImagesBlocked"), tone: .neutral) {
          NessieLink(mailText("mail.loadImages")) { showsImages = true }
        }
      }
      if isHTML {
        MailHTMLMessageView(
          html: message.body, allowRemoteImages: loadsImages, lightPaperOverride: scheme == .dark && lightPaper,
          onMailto: actions.write)
      } else {
        MailPlainTextMessageView(text: message.body, onMailto: actions.write)
      }
      if !message.attachments.isEmpty {
        MailMessageFiles(
          message: message, reader: files, save: { actions.save(message, $0) },
          sendToFinance: { actions.sendToFinance(message, $0) })
      }
      answers
    }
    .padding(.vertical, NessieSpace.s16)
    .nessiePageMargin()
    .accessibilityElement(children: .contain)
  }

  private var header: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      HStack(alignment: .top, spacing: NessieSpace.s8) {
        NessieAvatar(name: message.senderName, size: .sm)
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          Text(message.senderName).nessieText(.labelStrong, .ink)
          if let address = message.senderEmail, address != message.senderName.lowercased() {
            Text(address).nessieText(.caption, .inkMuted).textSelection(.enabled)
          }
        }
        Spacer(minLength: NessieSpace.s4)
        Text(MailDateFormatting.full(message.receivedAt)).nessieText(.caption, .inkMuted)
          .multilineTextAlignment(.trailing)
      }
      if isExternal { NessiePill(mailText("compose.externalSender"), tone: .warning) }
      if detailed { envelope } else { recipients }
      HStack(spacing: NessieSpace.s16) {
        NessieLink(L(detailed ? "Hide details" : "Details")) { detailed.toggle() }
        Spacer(minLength: NessieSpace.s0)
        if isHTML && scheme == .dark {
          NessieLink(mailText(lightPaper ? "mail.darkContrast" : "mail.lightPaper")) { lightPaper.toggle() }
        }
      }
    }
  }

  private var recipients: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s2) {
      let people = short(message.to)
      line(mailText("compose.to"), people.isEmpty ? mailText("compose.you") : people)
      if !message.cc.isEmpty { line(L("Cc"), short(message.cc)) }
    }
  }

  private var envelope: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s2) {
      line(mailText("compose.from"), message.fromRaw ?? message.senderName)
      line(mailText("compose.to"), message.to.isEmpty ? mailText("compose.you") : message.to.joined(separator: ", "))
      if !message.cc.isEmpty { line(L("Cc"), message.cc.joined(separator: ", ")) }
      if let address = message.replyTo { line(L("Reply-To"), address) }
    }
  }

  /// Two recipients are named; of more, the first and how many others.
  private func short(_ people: [String]) -> String {
    people.count <= 2 ? people.joined(separator: ", ") : people[0] + ", +" + String(people.count - 1)
  }

  private func line(_ label: String, _ value: String) -> some View {
    Text(label + ": " + value).nessieText(.caption, .inkMuted).textSelection(.enabled)
      .fixedSize(horizontal: false, vertical: true)
  }

  private var answers: some View {
    NessieButtonRow {
      NessieButton(mailText("compose.reply"), icon: .reply, size: .compact) { actions.reply(message, "reply") }
      if answersMore {
        NessieButton(mailText("compose.replyAll"), icon: .reply, size: .compact) { actions.reply(message, "replyAll") }
      }
      NessieButton(mailText("compose.forward"), icon: .forwardMail, size: .compact) {
        actions.reply(message, "forward")
      }
    }
  }
}
