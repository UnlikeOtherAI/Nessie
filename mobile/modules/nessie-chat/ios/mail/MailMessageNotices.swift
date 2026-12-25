import NessieUI
import SwiftUI

/// A mail server's word that an email never arrived, with a way to write to the right address.
struct MailDeliveryReport: View {
  let report: MailDeliveryReportItem
  let resend: () -> Void

  private var details: String {
    [report.finalRecipient.map { L("Recipient") + ": " + $0 }, report.diagnostic, report.status]
      .compactMap { $0 }.joined(separator: "\n")
  }

  var body: some View {
    NessieNotice(details, title: L("Delivery failed"), tone: .danger) {
      NessieLink(L("Edit & Resend"), action: resend)
    }
  }
}

/// An invitation in an email, answered in place.
struct MailInviteCard: View {
  let source: MailBridgeSource
  let messageID: String
  let invite: MailCalendarInviteItem
  @State private var answer: String?
  @State private var sending: String?
  @State private var failure: String?
  @State private var via = ""
  @State private var conflicts: [ChatValue] = []

  private static let answers = [("accept", "accepted"), ("tentative", "tentative"), ("decline", "declined")]

  private var given: String? { answer ?? Self.answers.first { $0.1 == invite.status }?.0 }

  private var time: String {
    let start = MailDateFormatting.full(invite.startsAt)
    guard let end = invite.endsAt else { return start }
    return start + " – " + MailDateFormatting.full(end)
  }

  var body: some View {
    NessieInset {
      NessieCardHeader(invite.summary, eyebrow: mailText("calendar.inviteLabel"))
      Text(time).nessieText(.footnote, .ink)
      if let place = invite.location { line(mailText("calendar.location", place)) }
      if let organizer = invite.organizer { line(mailText("calendar.organizer", organizer)) }
      NessieButtonRow {
        ForEach(Self.answers, id: \.0) { choice, _ in
          NessieButton(
            mailText("calendar.rsvp." + choice), variant: given == choice ? .primary : .secondary, size: .compact,
            isLoading: sending == choice
          ) { respond(choice) }
          .accessibilityAddTraits(given == choice ? .isSelected : [])
        }
      }
      .disabled(sending != nil)
      if let failure { NessieNotice(failure, tone: .danger) }
      if !via.isEmpty { line(mailText("calendar.rsvpSent", via)) }
      if !conflicts.isEmpty {
        NessieNotice(
          conflicts.map { $0["title"].text + " (" + MailDateFormatting.full($0["start"].text) + ")" }
            .joined(separator: "\n"),
          title: mailText("calendar.conflictsHeading", String(conflicts.count)), tone: .warning)
      }
    }
  }

  private func line(_ text: String) -> some View {
    Text(text).nessieText(.footnote, .inkMuted).fixedSize(horizontal: false, vertical: true)
  }

  private func respond(_ choice: String) {
    guard sending == nil, source.api.isActive else { return }
    sending = choice
    failure = nil
    Task {
      defer { sending = nil }
      do {
        let result = try await source.post(
          "calendar-rsvp", ["messageId": messageID, "inviteUid": invite.uid, "response": choice])
        answer = choice
        via = result["dispatchedVia"].text
        conflicts = result["conflicts"].items
      } catch { failure = chatFormRefusal(error, fallback: mailText("calendar.rsvpFailed")) }
    }
  }
}
