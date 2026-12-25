import SwiftUI

/// How long a customer may still be answered and how much a reply may hold. The server enforces both;
/// these lines only say beforehand what it will say.
struct ClientsInboxReplyWindow: View {
  let stream: ChatValue
  let text: String

  var body: some View {
    TimelineView(.periodic(from: .now, by: 30)) { clock in
      if let closes = inboxDate(stream["replyWindow"]["closesAt"].text), closes > clock.date {
        line(closes, now: clock.date)
      }
    }
    counter
  }

  @ViewBuilder private func line(_ closes: Date, now: Date) -> some View {
    let extended = stream["replyWindow"]["extended"].yes ? " · " + inboxText("window.personOnly") : ""
    let remaining = closes.timeIntervalSince(now)
    if remaining < 3600 {
      let minutes = max(1, Int((remaining / 60).rounded(.up)))
      let language = chatLocale().language.languageCode?.identifier ?? "en"
      let form = minutes == 1 ? "one" : language == "cs" && (2...4).contains(minutes) ? "few" : "other"
      Text(inboxFormat("window.within_" + form, ["count": String(minutes)]) + extended)
        .font(.caption.weight(.semibold)).foregroundStyle(.orange)
    } else {
      Text(by(closes, now: now) + extended).font(.caption).foregroundStyle(.secondary)
    }
  }

  private func by(_ closes: Date, now: Date) -> String {
    let calendar = Calendar.current
    let time = closes.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: chatLocale()))
    let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now),
      to: calendar.startOfDay(for: closes)).day ?? 0
    if days <= 0 { return inboxFormat("window.byToday", ["time": time]) }
    if days == 1 { return inboxFormat("window.byTomorrow", ["time": time]) }
    if days < 7 {
      let day = closes.formatted(Date.FormatStyle(locale: chatLocale()).weekday(.wide))
      return inboxFormat("window.byWeekday", ["day": day, "time": time])
    }
    let date = closes.formatted(Date.FormatStyle(locale: chatLocale()).day().month(.wide))
    return inboxFormat("window.byDate", ["date": date, "time": time])
  }

  @ViewBuilder private var counter: some View {
    let limit = stream["replyLimit"]
    if limit != .null {
      let body = text.trimmingCharacters(in: .whitespacesAndNewlines)
      let used = limit["unit"].text == "utf8_bytes" ? body.utf8.count : body.unicodeScalars.count
      let most = limit["max"].count
      if Double(used) >= Double(most) * 0.8 {
        Text(inboxFormat("composer.counter", ["used": used.formatted(), "max": most.formatted()]))
          .font(.caption.monospacedDigit()).foregroundStyle(used > most ? Color.red : Color.secondary)
      }
    }
  }
}

/// Meta's window has passed on every stream a reply could go to, so only a note is possible.
struct ClientsInboxWindowClosed: View {
  let api: ChatAPI
  let stream: ChatValue
  @State private var extended = false

  var body: some View {
    let name = inboxCustomerName(stream["customerDisplayName"].text, provider: stream["provider"].text)
    Text(inboxFormat(extended ? "composer.windowClosedExtended" : "composer.windowClosed", ["customer": name]))
      .font(.caption)
      .task {
        guard ["facebook", "instagram"].contains(stream["provider"].text) else { return }
        extended = (try? await api.get("/api/v1/comms/meta/status"))?["humanAgentWindow"].yes ?? false
      }
  }
}

/// An SMS number that cannot send still shows its history and takes notes; this says why.
struct ClientsInboxSmsUnavailable: View {
  let conversation: ChatValue

  var body: some View {
    if conversation["permissions"]["canNote"].yes &&
      conversation["streams"].items.contains(where: { $0["provider"].text == "sms" }) {
      Text(inboxText("sms.replyUnavailable")).font(.caption)
    }
  }
}
