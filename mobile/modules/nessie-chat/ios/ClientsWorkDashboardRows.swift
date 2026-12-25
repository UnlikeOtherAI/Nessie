import NessieUI
import SwiftUI

/// How long a reply has waited, as the web's dashboard writes it: "152d 10h 5m".
func workWait(_ since: String, now: Date = Date()) -> String {
  guard let date = workDate(since) else { return "" }
  let minutes = max(0, Int(now.timeIntervalSince(date) / 60))
  let days = minutes / 1440
  let hours = minutes % 1440 / 60
  func unit(_ seconds: Int, _ unit: Duration.UnitsFormatStyle.Unit) -> String {
    Duration.seconds(seconds).formatted(
      .units(allowed: [unit], width: .narrow, zeroValueUnits: .show(length: 1)).locale(chatLocale()))
  }
  return [
    days > 0 ? unit(days * 86_400, .days) : nil,
    days > 0 || hours > 0 ? unit(hours * 3600, .hours) : nil,
    unit(minutes % 60 * 60, .minutes),
  ].compactMap { $0 }.joined(separator: " ")
}

/// When a state began, as the web's queue dates it: the time today, then "yesterday", the weekday and the date.
func workSinceLabel(_ raw: String, now: Date = Date()) -> String {
  guard let date = workDate(raw) else { return "" }
  let calendar = Calendar.current
  let days = calendar.dateComponents(
    [.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day ?? 0
  let style = Date.FormatStyle(locale: chatLocale())
  if days == 0 { return date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: chatLocale())) }
  if days == 1 {
    let formatter = DateFormatter()
    formatter.locale = chatLocale()
    formatter.dateStyle = .medium
    formatter.timeStyle = .none
    formatter.doesRelativeDateFormatting = true
    return formatter.string(from: date)
  }
  if days > 1 && days < 7 { return date.formatted(style.weekday(.wide)) }
  if calendar.component(.year, from: date) == calendar.component(.year, from: now) {
    return date.formatted(style.day().month(.abbreviated))
  }
  return date.formatted(style.day().month(.abbreviated).year())
}

/// A person's picture in the library's avatar, with whether they are there.
struct WorkPersonAvatar: View {
  let api: ChatAPI
  let name: String
  let userID: String
  var uoaSub = ""
  var size: NessieAvatarSize = .md
  var presence: String?
  @State private var picture: UIImage?
  private var source: String { ChatAvatarSpec.person(id: userID, uoaSub: uoaSub) ?? "" }

  var body: some View {
    NessieAvatar(
      name: name, image: picture.map { Image(uiImage: $0) }, size: size,
      presence: presence.flatMap(NessiePresence.init(rawValue:))
    )
    .task(id: source) {
      guard let spec = ChatAvatarSpec(decoding: source) else {
        picture = nil
        return
      }
      picture = await ChatAvatarStore.shared.image(api, paths: spec.paths)
    }
  }
}

/// One waiting conversation: what was said last and by which network, how long it has waited and who has it.
struct WorkQueueRow: View {
  let api: ChatAPI
  let row: ChatValue
  /// The person it is assigned to is online, away or offline; nil while that is not known.
  let presence: String?

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(row["customerLabel"].text.isEmpty ? workText("queue.unknownCustomer") : row["customerLabel"].text)
        .font(.headline)
      preview
      HStack {
        Text(inboxText("providers." + row["provider"].text))
        Spacer()
        time
      }.font(.caption).foregroundStyle(.secondary)
      assignee.font(.caption)
    }
  }

  @ViewBuilder private var preview: some View {
    let message = row["latestMessage"]
    if message == .null {
      Text(workText("dashboard.inbox.noMessages")).foregroundStyle(.secondary)
    } else {
      let inbound = message["kind"].text == "inbound"
      let attachment = message["attachment"].text
      HStack(alignment: .firstTextBaseline, spacing: 4) {
        Image(systemName: inbound ? "arrow.down.left" : "arrow.up.right")
          .foregroundStyle(inbound ? Color.orange : Color.accentColor)
          .accessibilityLabel(workText(inbound ? "dashboard.inbox.customerWroteLast" : "dashboard.inbox.replied"))
        Text(attachment.isEmpty ? message["preview"].text : workText("dashboard.inbox.attachmentPreview",
          ["label": workText("dashboard.inbox.attachments." + attachment)])).lineLimit(2)
      }
    }
  }

  @ViewBuilder private var time: some View {
    if let waiting = workDate(row["oldestNeedsReplyAt"].text) {
      Label(workWait(row["oldestNeedsReplyAt"].text), systemImage: "clock")
        .accessibilityLabel(workText("dashboard.inbox.waiting",
          ["date": waiting.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale()))]))
    } else if let latest = workDate(row["latestMessageAt"].text) {
      Text(latest.formatted(Date.RelativeFormatStyle(presentation: .named).locale(chatLocale())))
    }
  }

  @ViewBuilder private var assignee: some View {
    let person = row["assignee"]
    if person == .null {
      Label(workText("dashboard.inbox.unassigned"), systemImage: "person")
        .foregroundStyle(.secondary)
    } else {
      let label = person["label"].text.isEmpty ? workText("common.unknownUser") : person["label"].text
      HStack(spacing: 6) {
        WorkPersonAvatar(api: api, name: label, userID: person["userId"].text, size: .xs, presence: presence)
        Text(label).lineLimit(1)
      }
    }
  }
}

/// One person of the team: whether they are there, since when, and what they have open.
struct WorkMemberRow: View {
  let api: ChatAPI
  let member: ChatValue
  /// Their presence entry; null when nothing has recorded one.
  let presence: ChatValue
  let openQueue: (String) -> Void

  var body: some View {
    let user = member["userId"].text
    let name = member["label"].text.isEmpty ? workText("common.unknownUser") : member["label"].text
    let state = presence["state"].text.isEmpty ? "offline" : presence["state"].text
    HStack(alignment: .top, spacing: 12) {
      WorkPersonAvatar(
        api: api, name: name, userID: user, uoaSub: user.isEmpty ? member["uoaSub"].text : "",
        presence: user.isEmpty ? nil : state)
      VStack(alignment: .leading, spacing: 2) {
        Text(name).font(.headline)
        status(state)
        open(user)
      }
    }
  }

  /// A custom status names itself, so the line under it says whose since it is.
  @ViewBuilder private func status(_ state: String) -> some View {
    let custom = presence["statusLabel"].text
    let stateName = workText("dashboard.members.status." + state)
    let shown = custom.isEmpty ? stateName : custom
    let emoji = presence["statusEmoji"].text
    Text(emoji.isEmpty ? shown : emoji + " " + shown).font(.caption)
    let since = workSinceLabel(presence["since"].text)
    if !since.isEmpty {
      Text(custom.isEmpty ? workText("dashboard.members.since", ["time": since])
        : workText("dashboard.members.stateSince", ["state": stateName, "time": since]))
        .font(.caption2).foregroundStyle(.secondary)
    }
  }

  @ViewBuilder private func open(_ user: String) -> some View {
    let count = member["openAssigned"].count
    if count > 0 && !user.isEmpty {
      Button(workCount("dashboard.members.open", count)) { openQueue(user) }.buttonStyle(.borderless)
    } else {
      Text(workText("dashboard.members.none")).font(.caption).foregroundStyle(.secondary)
    }
  }
}
