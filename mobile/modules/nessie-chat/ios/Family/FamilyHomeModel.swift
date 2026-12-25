import Foundation

/// What family Home shows, and in which order (`admin/src/family/home/home-model.ts`). Every
/// card reads a section's own data; this file only chooses and orders.
enum FamilyHomeCardID {
  case ask, forYou, childHelpers, jobs, today, helperReplies, shopping, toDo, children, addShopping
}

struct FamilyHomeLayout {
  let top: [FamilyHomeCardID]
  let left: [FamilyHomeCardID]
  let right: [FamilyHomeCardID]

  /// A grown-up: Ask and For you, the day and the children, then the lists and what helpers said.
  /// A child: their helpers, jobs and day, For you kept short and one field to add to Shopping.
  /// A young child: helpers, jobs and the day, and nothing else.
  init(viewer: FamilyViewer) {
    switch viewer.presentation {
    case .young:
      top = [.childHelpers]
      left = [.jobs]
      right = [.today]
    case .child:
      top = [.childHelpers]
      left = [.jobs, .today]
      right = [.forYou, .addShopping]
    case .grownUp:
      top = [.ask, .forYou]
      left = viewer.parent ? [.today, .children] : [.today]
      right = [.shopping, .toDo, .helperReplies]
    }
  }
}

/// A helper the family hired, and which of the family's own it is when it is one of those.
struct FamilyHelper: Identifiable, Equatable {
  let agent: ChatValue
  let recruitKey: String?
  var id: String { agent.id }

  /// What it does, in the family's words for one of its own, else as it was described.
  var job: String {
    recruitKey.map { familyHomeText("helpers.helper." + $0 + ".job") } ?? agent["role"].text
  }

  static let keys = ["digit", "lingo", "atom", "sage", "coach", "basil", "tick", "clip", "atlas"]

  /// Everybody hired: neither the app's own work agents nor the person's assistant.
  static func all(agents: [ChatValue], recruits: [ChatValue]) -> [FamilyHelper] {
    let hired = Dictionary(
      recruits.compactMap { recruit -> (String, String)? in
        let agent = recruit["hiredAgentId"].text
        let key = recruit["key"].text
        return agent.isEmpty || !keys.contains(key) ? nil : (agent, key)
      }, uniquingKeysWith: { first, _ in first })
    return agents.filter { !$0["systemManaged"].yes && $0["agentKind"].text != "personal_assistant" }
      .map { FamilyHelper(agent: $0, recruitKey: hired[$0.id]) }
  }
}

/// The newest thing a helper said in one chat.
struct FamilyHelperReply: Identifiable, Equatable {
  let channelID: String
  let agentID: String
  let text: String
  let at: Date
  var id: String { channelID }
}

/// One child's door to a helper: the chat they already have, or none when one would be started.
struct FamilyHelperDoor: Identifiable {
  let helper: FamilyHelper
  let channelID: String?
  var id: String { helper.id }
}

enum FamilyHomeRules {
  static let listPreview = 5
  static let replyDays = 7
  static let replyLimit = 3

  /// Every step there is, in order. Who gets which is `setupSteps`.
  static let allSetupSteps = ["welcome", "email", "helpers", "people", "done"]

  /// The person who made the family: the organisation's owner, who is no supervised child.
  static func madeTheFamily(_ account: ChatValue) -> Bool {
    !account["context"]["supervised"].yes && account["user"]["roleIds"].items.contains { $0.text == "owner" }
  }

  /// The steps of this person's setup (`setupStepsFor` in `admin/src/family/setup/steps.ts`).
  static func setupSteps(supervised: Bool, madeTheFamily: Bool) -> [String] {
    if supervised { return ["welcome", "done"] }
    return madeTheFamily ? allSetupSteps : ["welcome", "email", "done"]
  }

  /// Whether every one of this person's steps has been passed.
  static func setupFinished(account: ChatValue, progress: ChatValue) -> Bool {
    setupSteps(supervised: account["context"]["supervised"].yes, madeTheFamily: madeTheFamily(account))
      .allSatisfy { !progress["steps"][$0].text.isEmpty }
  }

  /// How many rows a card shows: fewer, and larger, the younger the reader.
  static func rowLimit(_ presentation: FamilyViewer.Presentation) -> Int {
    switch presentation {
    case .young: return 3
    case .child: return 4
    case .grownUp: return listPreview
    }
  }

  /// Morning until noon, afternoon until six, evening after; the small hours count as evening.
  static func greeting(name: String?, grownUp: Bool, now: Date) -> String {
    guard grownUp else {
      return name.map { familyHomeText("home.greeting.child", ["name": $0]) }
        ?? familyHomeText("home.greetingAlone.child")
    }
    let hour = FamilyDay.calendar.component(.hour, from: now)
    let part = hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 18 ? "afternoon" : "evening"
    return name.map { familyHomeText("home.greeting." + part, ["name": $0]) }
      ?? familyHomeText("home.greetingAlone." + part)
  }

  static func recentEnough(_ activity: String, now: Date) -> Bool {
    guard let at = FamilyDay.instant(activity) else { return false }
    return at >= FamilyDay.adding(days: -replyDays, to: now)
  }

  /// A top-level message of a helper's that is neither deleted nor withheld, as one line.
  static func newestReply(
    channelID: String, helperIDs: Set<String>, messages: [ChatValue], now: Date
  ) -> FamilyHelperReply? {
    let since = FamilyDay.adding(days: -replyDays, to: now)
    for message in messages.reversed() {
      guard let at = FamilyDay.instant(message["createdAt"].text) else { continue }
      if at < since { return nil }
      let agent = message["agentId"].text
      if message["role"].text == "system" || !message["rootMessageId"].text.isEmpty { continue }
      guard helperIDs.contains(agent), message["deletedAt"].text.isEmpty, !message["restricted"].yes
      else { continue }
      let text = FamilyChats.plainLine(chatMessageText(message))
      if !text.isEmpty { return FamilyHelperReply(channelID: channelID, agentID: agent, text: text, at: at) }
    }
    return nil
  }

  /// The helpers a child can open: a chat they have, or one the server lets them start.
  static func doors(_ helpers: [FamilyHelper], chats: [FamilyChat]) -> [FamilyHelperDoor] {
    helpers.compactMap { helper in
      let own = chats.first {
        $0.kind == .helper && !$0.personalAssistant && $0.helpers.count == 1 && $0.helpers.first?.id == helper.id
      }
      if let own { return FamilyHelperDoor(helper: helper, channelID: own.id) }
      return helper.agent["memberConversations"].yes || helper.agent["dmAddressable"].yes
        ? FamilyHelperDoor(helper: helper, channelID: nil) : nil
    }
  }

  private static func position(_ item: FamilyListItem) -> Double {
    item.task["position"].familyNumber ?? Double.greatestFiniteMagnitude
  }

  /// The open items and the ones ticked here since Home opened, each where it stood.
  static func inPlace(
    open: [FamilyListItem], ticked: [FamilyListItem], tickedHere: Set<String>
  ) -> [FamilyListItem] {
    (open + ticked.filter { tickedHere.contains($0.id) }).sorted {
      position($0) != position($1)
        ? position($0) < position($1) : $0.task["createdAt"].text < $1.task["createdAt"].text
    }
  }

  /// Overdue first, then today's, then the rest; inside each, the list's own order.
  static func byUrgency(_ items: [FamilyListItem], now: Date) -> [FamilyListItem] {
    items.enumerated().sorted {
      let left = urgency($0.element, now: now)
      let right = urgency($1.element, now: now)
      return left != right ? left < right : $0.offset < $1.offset
    }.map(\.element)
  }

  private static func urgency(_ item: FamilyListItem, now: Date) -> Int {
    guard let due = FamilyDay.instant(item.task["dueDate"].text) else { return 2 }
    let day = FamilyDay.startOfDay(due)
    let today = FamilyDay.startOfDay(now)
    if day < today { return 0 }
    if day > today { return 2 }
    return !FamilyDay.isMidnight(due) && due < now ? 0 : 1
  }

  /// To do on Home: up to five items given to this person or to nobody.
  static func toDoPicks(_ items: [FamilyListItem], viewer: String, now: Date) -> [FamilyListItem] {
    let mine = items.filter { ["", viewer].contains($0.task["assigneeUserId"].text) }
    return Array(byUrgency(mine, now: now).prefix(listPreview))
  }

  /// A person's jobs for today: what is theirs and open, and what of theirs was ticked today.
  static func jobs(
    open: [FamilyListItem], ticked: [FamilyListItem], viewer: String, now: Date
  ) -> (done: Int, total: Int) {
    let today = FamilyDay.startOfDay(now)
    let mine = { (item: FamilyListItem) in item.task["assigneeUserId"].text == viewer }
    let done = ticked.filter {
      mine($0) && (FamilyDay.instant($0.task["updatedAt"].text) ?? .distantPast) >= today
    }.count
    return (done, done + open.filter(mine).count)
  }
}
