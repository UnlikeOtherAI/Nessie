import NessieUI
import SwiftUI

/// From your helpers: the newest reply from each chat this person has with a helper the family
/// hired, from the last seven days, at most three. Nessie's own chat is not here: Ask is above.
struct FamilyHomeReplies: View {
  let screen: FamilyScreen
  let people: FamilyHomePeople
  let parent: Bool
  let now: Date
  let revision: Int

  private struct Read {
    var replies: [FamilyHelperReply] = []
    var failed = false
  }

  @State private var read: Read?
  @State private var attempt = 0

  private var api: ChatAPI { screen.api }
  private var helperIDs: Set<String> { Set(people.helpers.map(\.id)) }

  private var candidates: [FamilyChat] {
    let ids = helperIDs
    return people.chats.filter { chat in
      !chat.personalAssistant && chat.helpers.contains { ids.contains($0.id) }
        && FamilyHomeRules.recentEnough(chat.lastActivity, now: now)
    }
  }

  var body: some View {
    Group {
      if people.helpers.isEmpty {
        if parent {
          FamilyHomeCard(title: familyHomeText("home.helpers.title")) {
            NessieListRow(familyHomeText("home.helpers.none"), accessory: .chevron, titleLines: 3) {
              screen.navigate(FamilyRoute.helpers + "?tab=add")
            }
          }
        } else {
          LoadStandIn()
        }
      } else if let read {
        if !read.replies.isEmpty || read.failed { card(read) } else { LoadStandIn() }
      } else if !candidates.isEmpty {
        FamilyHomeCard(title: familyHomeText("home.helpers.title")) {
          NessieSpinner(familyHomeText("home.card.loading"))
        }
      } else {
        LoadStandIn()
      }
    }
    .task(id: [String(revision), String(attempt)] + candidates.map(\.id)) { await load() }
  }

  private func card(_ read: Read) -> some View {
    FamilyHomeCard(title: familyHomeText("home.helpers.title")) {
      if read.replies.isEmpty {
        NessieErrorState(familyHomeText("home.card.failed"), layout: .inline) {
          self.read = nil
          attempt += 1
        }
      }
      ForEach(read.replies) { reply in
        if let helper = people.helpers.first(where: { $0.id == reply.agentID }) {
          let name = helper.agent["name"].text
          NessieListRow(
            name, subtitle: reply.text, leading: .avatar(helper.avatar()), accessory: .chevron,
            subtitleLines: 2
          ) { screen.navigate(FamilyRoute.conversation(reply.channelID)) }
        }
      }
    }
  }

  @MainActor private func load() async {
    var replies: [FamilyHelperReply] = []
    var failed = false
    let ids = helperIDs
    for chat in candidates {
      do {
        let page = try await ChatTranscriptPage.read(api, thread: chat.channel["defaultThreadId"].text, root: nil)
        if let reply = FamilyHomeRules.newestReply(
          channelID: chat.id, helperIDs: ids, messages: page.messages, now: now) {
          replies.append(reply)
        }
      } catch {
        if Task.isCancelled { return }
        failed = true
      }
    }
    guard !Task.isCancelled, api.isActive else { return }
    read = Read(
      replies: Array(replies.sorted { $0.at > $1.at }.prefix(FamilyHomeRules.replyLimit)), failed: failed)
  }
}

/// A child's Home starts with their helpers: the ones a parent let them use that they can open,
/// and their own Nessie last. Outside the hours a parent set, the card says when they are back.
struct FamilyHomeChildHelpers: View {
  let screen: FamilyScreen
  let people: FamilyHomePeople
  /// Portrait and name only: a young child's tile.
  let plain: Bool

  @State private var asleep: String?
  @State private var opening = false
  @State private var error: String?

  private var api: ChatAPI { screen.api }

  var body: some View {
    FamilyHomeCard(title: familyHomeText("home.childHelpers.title")) {
      if let asleep { NessieNotice(asleep, tone: .info).nessiePageMargin() }
      ForEach(FamilyHomeRules.doors(people.helpers, chats: people.chats)) { door in
        let name = door.helper.agent["name"].text
        NessieListRow(
          name, subtitle: plain ? nil : door.helper.job,
          leading: .avatar(door.helper.avatar(size: plain ? .xxl : .xl)), accessory: .chevron
        ) { open(door, name: name) }
      }
      let nessie = familyHomeText("shell.helpers.nessie")
      NessieListRow(
        nessie, subtitle: plain ? nil : familyHomeText("home.childHelpers.nessie"),
        leading: .avatar(FamilyArt.nessieAvatar(nessie, size: plain ? .xxl : .xl)), accessory: .chevron
      ) { openAssistant(nessie) }
      if let error { FamilyRefusalLine(text: error) }
    }
    .task { await loadHours() }
  }

  private func open(_ door: FamilyHelperDoor, name: String) {
    if let channel = door.channelID {
      screen.navigate(FamilyRoute.conversation(channel))
      return
    }
    start(name) {
      try await api.get(
        "/api/v1/messaging/channels/conversations", "POST", ["agentIds": [door.helper.id], "userIds": [String]()]
      ).id
    }
  }

  private func openAssistant(_ name: String) {
    start(name) { try await FamilyAssistant.chat(api).id }
  }

  private func start(_ name: String, _ channel: @escaping @MainActor () async throws -> String) {
    guard !opening else { return }
    opening = true
    error = nil
    Task { @MainActor in
      defer { opening = false }
      do {
        let id = try await channel()
        guard !Task.isCancelled, api.isActive else { return }
        screen.navigate(FamilyRoute.conversation(id))
      } catch {
        guard !Task.isCancelled, api.isActive else { return }
        self.error = familyHomeText("home.childHelpers.failed", ["name": name])
      }
    }
  }

  /// A member with no hours, or whose hours could not be read, has no line.
  @MainActor private func loadHours() async {
    guard let hours = try? await api.get("/api/v1/identity/me/agent-hours", forceNetwork: true),
      !Task.isCancelled, api.isActive
    else { return }
    asleep = Self.asleepLine(hours)
  }

  static func asleepLine(_ hours: ChatValue) -> String? {
    let days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    let reopens = hours["reopens"]
    let parts = reopens["start"].text.split(separator: ":").compactMap { Int($0) }
    guard !hours["open"].yes, parts.count == 2, let index = days.firstIndex(of: reopens["day"].text) else {
      return nil
    }
    // 1 January 2024 was a Monday: a fixed week to name a weekday from.
    let calendar = Calendar(identifier: .gregorian)
    let clock = DateComponents(year: 2024, month: 1, day: 1 + index, hour: parts[0], minute: parts[1])
    guard let at = calendar.date(from: clock), let offset = reopens["dayOffset"].familyNumber else { return nil }
    let time = FamilyDay.time(at)
    switch Int(offset) {
    case 0: return familyHomeText("home.childHelpers.asleep.today", ["time": time])
    case 1: return familyHomeText("home.childHelpers.asleep.tomorrow", ["time": time])
    default:
      let day = at.formatted(Date.FormatStyle(locale: chatLocale()).weekday(.wide))
      return familyHomeText("home.childHelpers.asleep.later", ["day": day, "time": time])
    }
  }
}
