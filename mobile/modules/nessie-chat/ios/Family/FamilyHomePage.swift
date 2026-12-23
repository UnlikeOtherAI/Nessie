import NessieUI
import SwiftUI

/// What Home shows, and in which order (`homeLayout` in `admin/src/family/home/home-model.ts`):
/// what needs the person, then what is happening today. A grown-up: Ask, For you, the day and
/// the children, then the lists and what helpers said. A child: their helpers, their jobs and
/// their day. A young child: helpers, jobs and the day, and nothing else.
enum FamilyHomeCard: String {
  case ask, forYou, childHelpers, jobs, today, helperReplies, shopping, toDo, children, addShopping
}

enum FamilyHome {
  /// The notice a person dismisses once (`MEMBER_GUIDANCE_NOTICE`, kept in `person.dismissedNotices`).
  static let rulesNotice = "member-guidance"

  static func cards(_ viewer: FamilyViewer) -> [FamilyHomeCard] {
    switch viewer.presentation {
    case .young: return [.childHelpers, .jobs, .today]
    case .child: return [.childHelpers, .jobs, .today, .forYou, .addShopping]
    case .grownUp:
      return [.ask, .forYou, .today] + (viewer.parent && !viewer.supervised ? [.children] : [])
        + [.shopping, .toDo, .helperReplies]
    }
  }

  /// How many rows a card shows: fewer, and larger, the younger the reader.
  static func rowLimit(_ presentation: FamilyViewer.Presentation) -> Int {
    presentation == .young ? 3 : presentation == .child ? 4 : 5
  }

  /// Morning until noon, afternoon until six, evening after; a child is simply greeted.
  static func greeting(name: String, presentation: FamilyViewer.Presentation, now: Date) -> String {
    let hour = FamilyDay.calendar.component(.hour, from: now)
    let part = presentation != .grownUp ? "child" : (5..<12).contains(hour) ? "morning"
      : (12..<18).contains(hour) ? "afternoon" : "evening"
    let first = FamilyWeek.firstName(name)
    return first.isEmpty
      ? familyText("home.greetingAlone." + part) : familyText("home.greeting." + part, ["name": first])
  }
}

/// What Home has read. Each card reads and fails on its own, so one slow answer holds up nothing.
@MainActor
final class FamilyHomeModel: ObservableObject {
  struct Base {
    let viewer: FamilyViewer
    let name: String
    let lists: [FamilyList]
  }

  struct Day {
    let week: ChatValue
    let days: [FamilyWeekDay]
    let faces: [String: FamilyFace]
  }

  struct Door: Identifiable {
    let helper: FamilyHelper
    let channel: String?
    var id: String { helper.id }
  }

  struct Reply: Identifiable {
    let channel: String
    let helper: FamilyHelper
    let text: String
    var id: String { channel }
  }

  struct Child: Identifiable {
    let member: FamilyMember
    let line: String
    var id: String { member.id }
  }

  @Published var phase: NessieLoadPhase<Base> = .loading
  @Published var alerts: NessieLoadPhase<[ChatValue]> = .loading
  @Published var setupWaiting = false
  @Published var rulesNotice = false
  @Published var day: NessieLoadPhase<Day> = .loading
  @Published var doors: NessieLoadPhase<[Door]> = .loading
  @Published var asleep: String?
  @Published var replies: NessieLoadPhase<[Reply]> = .loading
  /// The family has no helper yet: Home offers one instead of what helpers said.
  @Published var noHelpers = false
  @Published var children: NessieLoadPhase<[Child]> = .loading
  let shopping = FamilyListModel()
  let toDo = FamilyListModel()

  func load(_ api: ChatAPI) async {
    do {
      async let project = FamilyHousehold.projectID(api)
      let account = try await api.get("/api/auth/me")
      let viewer = FamilyViewer(
        account: account, teamID: api.teamID, teamName: api.teams.first { $0.id == api.teamID }?.label ?? "")
      var lists: [FamilyList] = []
      if let projectID = try await project {
        lists = FamilyLists.ordered(
          try await api.get("/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/boards").items)
      }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Base(viewer: viewer, name: account["user"]["displayName"].text, lists: lists))
      let cards = FamilyHome.cards(viewer)
      await withTaskGroup(of: Void.self) { group in
        if cards.contains(.forYou) { group.addTask { await self.readForYou(api, viewer: viewer) } }
        if cards.contains(.today) { group.addTask { await self.readDay(api) } }
        if cards.contains(.childHelpers) { group.addTask { await self.readDoors(api) } }
        if cards.contains(.helperReplies) { group.addTask { await self.readReplies(api) } }
        if cards.contains(.children) { group.addTask { await self.readChildren(api) } }
        if let list = lists.first(where: { $0.kind == .shopping }) {
          group.addTask { await self.shopping.load(api, boardID: list.id) }
        }
        if let list = lists.first(where: { $0.kind == .toDo }) {
          group.addTask { await self.toDo.load(api, boardID: list.id) }
        }
      }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("home.card.failed"))
    }
  }

  func readForYou(_ api: ChatAPI, viewer: FamilyViewer) async {
    async let settings = try? FamilySettings.read(api, ["person.firstRun", "person.dismissedNotices"])
    do {
      let page = try await api.page("/api/v1/messaging/alerts?limit=20&unread=true")
      guard api.isActive else { return }
      alerts = .loaded(page["data"].items)
    } catch {
      guard api.isActive else { return }
      alerts = .failed(familyText("home.card.failed"))
    }
    let read = await settings ?? [:]
    guard api.isActive else { return }
    setupWaiting = !FamilySetup.finished(read["person.firstRun"] ?? .null, viewer: viewer)
    let dismissed = (read["person.dismissedNotices"] ?? .null)["notices"].items
      .contains { $0.text == FamilyHome.rulesNotice }
    let rules = dismissed || viewer.parent ? false : await hasRules(api)
    guard api.isActive else { return }
    rulesNotice = rules
  }

  /// Whether a parent wrote rules a helper follows for this person. Their chats with helpers say
  /// so (`guidanceForYou`), and only that the rules exist, never what they say.
  private func hasRules(_ api: ChatAPI) async -> Bool {
    guard let rooms = try? await api.get("/api/v1/messaging/channels").items,
      let agents = try? await api.get("/api/v1/agents?scope=all").items
    else { return false }
    let chats = FamilyChats.build(
      channels: rooms, users: [], agents: agents, viewer: api.userID, assistantChannel: ""
    ).filter { $0.kind == .helper }
    for chat in chats.prefix(8) {
      let mark = try? await api.get("/api/v1/identity/channels/" + ClientsLink.segment(chat.id) + "/supervision")
      if mark?["guidanceForYou"].yes == true { return true }
    }
    return false
  }

  func readDay(_ api: ChatAPI) async {
    let start = FamilyDay.startOfDay(Date())
    let query = "?from=" + FamilyDay.iso(start) + "&to=" + FamilyDay.iso(FamilyDay.adding(days: 2, to: start))
    do {
      let week = try await api.get("/api/v1/comms/calendar/team-week" + query)
      guard api.isActive else { return }
      day = .loaded(Day(
        week: week, days: FamilyWeek.layout(week, start: start, count: 2),
        faces: FamilyFace.byID(FamilyFace.all(week))))
    } catch {
      guard api.isActive else { return }
      day = .failed(familyText("home.card.failed"))
    }
  }

  /// The helpers a child can open: each with the chat they already have with it, or none when
  /// the server would start one. A helper they could neither open nor start is left out.
  func readDoors(_ api: ChatAPI) async {
    do {
      async let rooms = api.get("/api/v1/messaging/channels")
      async let hours = try? api.get("/api/v1/identity/me/agent-hours")
      let helpers = try await FamilyHelpers.load(api)
      let chats = FamilyChats.build(
        channels: try await rooms.items, users: [], agents: helpers.map(\.agent), viewer: api.userID,
        assistantChannel: "")
      let doors = helpers.compactMap { helper -> Door? in
        let own = chats.first {
          $0.kind == .helper && !$0.personalAssistant && $0.helpers.count == 1 && $0.helpers[0].id == helper.id
        }
        if let own { return Door(helper: helper, channel: own.id) }
        return helper.agent["memberConversations"].yes || helper.agent["dmAddressable"].yes
          ? Door(helper: helper, channel: nil) : nil
      }
      let rest = await hours
      guard api.isActive else { return }
      self.doors = .loaded(doors)
      asleep = rest.flatMap(Self.asleepLine)
    } catch {
      guard api.isActive else { return }
      doors = .failed(familyText("home.card.failed"))
    }
  }

  /// "Your helpers are asleep until 07:00", while a child's helpers keep hours and are closed.
  /// The server says when they answer again: in how many days, and at what time of day.
  private static func asleepLine(_ hours: ChatValue) -> String? {
    let back = hours["reopens"]
    guard !hours["hours"].isNull, !hours["open"].yes, !back.isNull else { return nil }
    let time = FamilyHours.said(back["start"].text)
    switch back["dayOffset"].count {
    case 0: return familyText("home.childHelpers.asleep.today", ["time": time])
    case 1: return familyText("home.childHelpers.asleep.tomorrow", ["time": time])
    case let days:
      let day = FamilyDay.adding(days: days, to: Date())
        .formatted(Date.FormatStyle(locale: chatLocale()).weekday(.wide))
      return familyText("home.childHelpers.asleep.later", ["day": day, "time": time])
    }
  }

  /// The newest thing a helper said in each chat that moved in the last seven days, at most three.
  func readReplies(_ api: ChatAPI) async {
    do {
      async let rooms = api.get("/api/v1/messaging/channels")
      let helpers = try await FamilyHelpers.load(api)
      let since = Date().addingTimeInterval(-7 * 24 * 60 * 60)
      let chats = FamilyChats.build(
        channels: try await rooms.items, users: [], agents: helpers.map(\.agent), viewer: api.userID,
        assistantChannel: ""
      ).filter { !$0.helpers.isEmpty && (FamilyDay.instant($0.lastActivity) ?? .distantPast) >= since }
      var found: [(Date, Reply)] = []
      await withTaskGroup(of: (Date, Reply)?.self) { group in
        for chat in chats.prefix(8) {
          group.addTask {
            let thread = chat.channel["defaultThreadId"].text
            guard UUID(uuidString: thread) != nil,
              let page = try? await ChatTranscriptPage.read(api, thread: thread, root: nil)
            else { return nil }
            for message in page.messages.reversed() {
              guard let said = FamilyDay.instant(message["createdAt"].text), said >= since else { return nil }
              let agent = message["agentId"].text
              guard message["role"].text != "system", message["rootMessageId"].text.isEmpty,
                message["deletedAt"].text.isEmpty, !message["restricted"].yes,
                let helper = helpers.first(where: { $0.id == agent })
              else { continue }
              let text = FamilyChats.plainLine(chatMessageText(message))
              if text.isEmpty { continue }
              return (said, Reply(channel: chat.id, helper: helper, text: text))
            }
            return nil
          }
        }
        for await reply in group { if let reply { found.append(reply) } }
      }
      guard api.isActive else { return }
      noHelpers = helpers.isEmpty
      replies = .loaded(found.sorted { $0.0 > $1.0 }.prefix(3).map(\.1))
    } catch {
      guard api.isActive else { return }
      replies = .failed(familyText("home.card.failed"))
    }
  }

  /// A row per child with how their chats with helpers went today, from what a parent may read.
  func readChildren(_ api: ChatAPI) async {
    do {
      let roster = try await FamilyRoster.load(api)
      var rows: [Child] = []
      for child in roster.children where !child.userID.isEmpty {
        let chats = (try? await api.get(
          "/api/v1/identity/people/" + ClientsLink.segment(child.userID) + "/supervision/conversations"))?["items"]
          .items
        rows.append(Child(member: child, line: Self.childLine(chats)))
      }
      guard api.isActive else { return }
      children = .loaded(rows)
    } catch {
      guard api.isActive else { return }
      children = .failed(familyText("home.card.failed"))
    }
  }

  private static func childLine(_ chats: [ChatValue]?) -> String {
    guard let chats else { return familyText("home.children.failed") }
    let newest = chats.max { $0["lastMessageAt"].text < $1["lastMessageAt"].text }
    guard let newest else { return familyText("home.children.none") }
    let helpers = familyList(newest["agents"].items.map { $0["name"].text }.filter { !$0.isEmpty })
    let today = FamilyDay.startOfDay(Date())
    let count = chats.filter { (FamilyDay.instant($0["lastMessageAt"].text) ?? .distantPast) >= today }.count
    return count > 0
      ? familyCount("home.children.today", count, ["helpers": helpers])
      : familyText("home.children.lastWith", ["helpers": helpers])
  }
}

/// `/family` — Home. What is asked first, then the day, the lists and what helpers said, drawn
/// for who is looking.
struct FamilyHomePage: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  /// Something that changes what is waiting was done here (an alert read).
  let changed: () -> Void

  @StateObject private var model = FamilyHomeModel()
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await model.load(api) }, content: {
      NessieLoadState(model.phase, skeleton: .cards, retry: { revision += 1 }, content: { base in
        NessiePageHeader(
          FamilyHome.greeting(name: base.name, presentation: base.viewer.presentation, now: Date()),
          subtitle: subtitle(base))
        ForEach(FamilyHome.cards(base.viewer), id: \.self) { card in
          FamilyHomeCards(api: api, model: model, base: base, navigate: navigate, changed: changed).card(card)
        }
      })
    })
    .navigationTitle(familyText("home.title"))
    .toolbar {
      ToolbarItem(placement: .topBarTrailing) {
        NessieIconButton(.person, label: familyText("home.me"), variant: .plain, size: .compact) {
          navigate(FamilyRoute.myself)
        }
      }
    }
    .task(id: revision) { await model.load(api) }
  }

  private func subtitle(_ base: FamilyHomeModel.Base) -> String {
    let date = FamilyDay.longDay(Date())
    return base.viewer.presentation == .grownUp && !base.viewer.teamName.isEmpty
      ? familyText("home.subtitle", ["date": date, "family": base.viewer.teamName]) : date
  }
}
