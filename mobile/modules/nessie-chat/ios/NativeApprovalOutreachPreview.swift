import SwiftUI

/// What a batch's Send would send, in the same order and words as the web review: where it goes out from, to
/// how many, who is left out and why, the text per language and what it costs. Read-only, and every sample is
/// shown whole, because the first recipient of each language is what the approver is agreeing to.
struct NativeOutreachPreviewView: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.locale) private var locale
  let preview: NativeOutreachPreview
  /// A decided request shows the batch as it was, without the moment it would have gone out.
  let recorded: Bool

  private func count(_ value: Int) -> String { value.formatted(.number.locale(locale)) }

  private var channelName: String {
    switch preview.channel {
    case "sms": L("SMS")
    case "whatsapp": L("WhatsApp")
    default: L("Email")
    }
  }

  private var endpoint: String {
    let line = channelName + " · " + preview.label
    return preview.address.isEmpty || preview.address == preview.label ? line : line + " (" + preview.address + ")"
  }

  private var schedule: String {
    preview.scheduledFor.map { NativeApprovalTime.utcMoment($0, locale: locale) }
      ?? L("As soon as you press Send")
  }

  private func skipLabel(_ key: String) -> String {
    switch key {
    case "optedOut": L("Opted out")
    case "declined": L("Declined marketing")
    case "notConfirmed": L("Consent not confirmed")
    case "suppressed": L("Unsubscribed or bounced")
    case "noAddress": L("No number or address")
    case "duplicate": L("Duplicates")
    case "restricted": L("Not readable by you")
    case "tooRecent": L("Messaged in the last 24 hours")
    case "noApprovedTemplate": L("No approved WhatsApp template")
    default: L("Missing a field value")
    }
  }

  private var cost: String {
    if preview.channel == "email" { return L("No charge") }
    guard let segments = preview.segments else { return L("priced as each text is sent") }
    let used = String(format: L("%@ SMS segments"), count(segments))
    guard let credits = preview.credits, let currency = preview.currency else {
      return used + ", " + L("priced as each text is sent")
    }
    let amount = credits.formatted(.number.locale(locale).precision(.fractionLength(0...2)))
    return String(format: L("%1$@ %2$@"), amount, currency) + " (" + used + ")"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      VStack(alignment: .leading, spacing: 4) {
        field(L("Channel"), endpoint)
        field(L("Purpose"), preview.purpose == "service" ? L("Service") : L("Marketing"))
        field(L("Recipients"), count(preview.recipients))
        if !recorded { field(L("Sends"), schedule) }
      }
      skipped
      ForEach(Array(preview.languages.enumerated()), id: \.offset) { _, entry in language(entry) }
      VStack(alignment: .leading, spacing: 4) {
        field(L("Estimated cost"), cost)
        if preview.translations > 0 {
          field(L("Translations"),
            String(format: L("%@, charged to the team’s AI credits"), count(preview.translations)))
        }
      }
    }
  }

  @ViewBuilder private var skipped: some View {
    if !preview.skipped.isEmpty {
      let total = preview.skipped.reduce(0) { $0 + $1.count }
      VStack(alignment: .leading, spacing: 4) {
        Text(String(format: L("Not sent (%@)"), count(total))).font(.subheadline.weight(.semibold))
        ForEach(Array(preview.skipped.enumerated()), id: \.offset) { _, entry in
          field(skipLabel(entry.key), count(entry.count))
        }
      }
    }
  }

  private func language(_ entry: NativeOutreachPreview.Language) -> some View {
    let name = locale.localizedString(forIdentifier: entry.tag) ?? entry.tag
    return VStack(alignment: .leading, spacing: 4) {
      Text(String(format: L("%1$@ (%2$@)"), name, count(entry.recipients))).font(.subheadline.weight(.semibold))
      if let body = entry.body {
        if let subject = entry.subject { field(L("Subject"), subject) }
        Text(body).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
      } else {
        Text(L("Nobody in this language has every field filled.")).font(.caption).foregroundStyle(palette.textMuted)
      }
    }
  }

  private func field(_ label: String, _ value: String) -> some View {
    HStack(alignment: .firstTextBaseline) {
      Text(label).font(.caption).foregroundStyle(palette.textMuted).frame(width: 110, alignment: .leading)
      Text(value).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}
