import Foundation

/// Every Nessie Family screen. The app draws all of them itself; the addresses are the web
/// section's own (`admin/src/family/shell/routes.tsx`), so a link, an alert or a push opens the
/// same screen on either. `more` is the app's own: the list behind the tab bar's last tab.
enum FamilySection: String, CaseIterable {
  case home, more
  case chats, chat, newChat
  case lists, list
  case calendar
  case helpers
  case notes, note
  case safe
  case parents, people, plan, child, childChat, childMemories
  case myself, help, setup
}

/// A family address: which screen owns it, and its parsed parts.
struct FamilyRoute: Equatable {
  let section: FamilySection
  let path: String
  let parts: [String]
  private let query: [URLQueryItem]

  init?(path: String) {
    guard path.hasPrefix("/"), !ChatPath.pathname(path).contains("//"), !path.contains("#"),
      !path.contains("\\"), !path.contains(where: { $0.isNewline })
    else { return nil }
    let parts = ChatPath.parts(path)
    guard parts.first == "family", let section = Self.section(of: parts) else { return nil }
    self.section = section
    self.path = path
    self.parts = parts
    query = URLComponents(string: path)?.queryItems ?? []
  }

  func value(_ index: Int) -> String {
    guard parts.indices.contains(index) else { return "" }
    return parts[index].removingPercentEncoding ?? parts[index]
  }

  /// One value of the address's query (`?tab=add`); empty when it has none.
  func asked(_ name: String) -> String { query.first { $0.name == name }?.value ?? "" }

  /// Every value of a repeated query (`?person=a&person=b`).
  func askedAll(_ name: String) -> [String] { query.filter { $0.name == name }.compactMap(\.value) }

  /// The day a new calendar entry was asked for (`/family/calendar?new=YYYY-MM-DD`).
  var newEntryDay: String? {
    let day = asked("new")
    return section == .calendar && FamilyDay.date(of: day) != nil ? day : nil
  }

  /// The reply thread a conversation address names (`…/threads/<id>/replies/<message>`).
  var replyRoot: String? { section == .chat && parts.count == 7 ? value(6) : nil }

  var defaultTitle: String {
    switch section {
    case .home: return familyText("shell.sections.home")
    case .more: return familyText("shell.navigation.more")
    case .chats, .chat: return familyText("chat.title")
    case .newChat: return familyText("chat.new.title")
    case .lists, .list: return familyText("lists.title")
    case .calendar: return familyText("calendar.title")
    case .helpers: return familyText("shell.sections.helpers")
    case .notes, .note: return familyText("shell.sections.notes")
    case .safe: return familyText("shell.sections.safe")
    case .parents, .people, .plan, .child, .childChat, .childMemories: return familyText("shell.sections.parents")
    case .myself: return familyText("shell.sections.me")
    case .help: return familyText("shell.sections.help")
    case .setup: return familyText("shell.sections.setup")
    }
  }

  static let home = "/family"
  static let more = "/family/more"
  static let chats = "/family/chat"
  static let newChat = "/family/chat/new"
  static let lists = "/family/lists"
  static let calendar = "/family/calendar"
  static let helpers = "/family/helpers"
  static let notes = "/family/notes"
  static let safe = "/family/safe"
  static let parents = "/family/parents"
  static let people = "/family/parents/people"
  static let plan = "/family/parents/plan"
  static let myself = "/family/me"
  static let help = "/family/help"
  static let setup = "/family/setup"

  static func list(_ boardID: String) -> String { lists + "/" + ClientsLink.segment(boardID) }
  static func conversation(_ channelID: String) -> String { chats + "/" + ClientsLink.segment(channelID) }
  static func note(_ pageID: String) -> String { notes + "/" + ClientsLink.segment(pageID) }
  static func child(_ userID: String) -> String { parents + "/children/" + ClientsLink.segment(userID) }
  static func childChat(_ userID: String, _ threadID: String) -> String {
    child(userID) + "/chats/" + ClientsLink.segment(threadID)
  }
  static func childMemories(_ userID: String) -> String { child(userID) + "/memories" }
  static func setupStep(_ step: String) -> String { setup + "/" + step }
  static func newChat(person: String? = nil, helper: String? = nil) -> String {
    var query = URLComponents()
    query.queryItems = (person.map { [URLQueryItem(name: "person", value: $0)] } ?? [])
      + (helper.map { [URLQueryItem(name: "helper", value: $0)] } ?? [])
    return newChat + ((query.queryItems ?? []).isEmpty ? "" : "?" + (query.percentEncodedQuery ?? ""))
  }

  private static func section(of parts: [String]) -> FamilySection? {
    let rest = Array(parts.dropFirst())
    switch (rest.first, rest.count) {
    case (nil, _): return .home
    case ("more", 1): return .more
    case ("chat", 1): return .chats
    case ("chat", 2): return rest[1] == "new" ? .newChat : .chat
    case ("chat", 6): return rest[2] == "threads" && rest[4] == "replies" ? .chat : nil
    case ("lists", 1): return .lists
    case ("lists", 2): return .list
    case ("calendar", 1): return .calendar
    case ("helpers", 1): return .helpers
    case ("notes", 1): return .notes
    case ("notes", 2): return .note
    case ("safe", 1): return .safe
    case ("me", 1): return .myself
    case ("help", 1): return .help
    case ("setup", 1), ("setup", 2): return .setup
    case ("parents", _): return parents(rest)
    default: return nil
    }
  }

  private static func parents(_ rest: [String]) -> FamilySection? {
    switch rest.count {
    case 1: return .parents
    case 2: return rest[1] == "people" ? .people : rest[1] == "plan" ? .plan : nil
    case 3: return rest[1] == "children" ? .child : nil
    case 4: return rest[1] == "children" && rest[3] == "memories" ? .childMemories : nil
    case 5: return rest[1] == "children" && rest[3] == "chats" ? .childChat : nil
    default: return nil
    }
  }
}

/// Addresses other parts of Nessie use for what the family shows on its own screens
/// (`admin/src/family/shell/family-addresses.ts`): an alert, a push or a link in a message names
/// the work address, and the family opens its own.
enum FamilyAddresses {
  static func family(_ path: String) -> String? {
    if FamilyRoute(path: path) != nil { return path }
    let parts = ChatPath.parts(path)
    let query = URLComponents(string: path)?.queryItems ?? []
    func asked(_ name: String) -> String { query.first { $0.name == name }?.value ?? "" }
    switch parts.first {
    case "channels" where parts.count == 2 || parts.count == 4:
      return FamilyRoute.conversation(parts[1])
    case "channels" where parts.count == 6 && parts[2] == "threads" && parts[4] == "replies":
      return FamilyRoute.conversation(parts[1]) + "/threads/" + parts[3] + "/replies/" + parts[5]
    case "admin" where parts.count >= 4 && parts[1] == "people" && parts[3] == "conversations":
      let thread = asked("conversation")
      return thread.isEmpty ? FamilyRoute.child(parts[2]) : FamilyRoute.childChat(parts[2], thread)
    case "admin" where parts.count >= 2 && parts[1] == "people": return FamilyRoute.people
    case "admin" where parts.count >= 2 && parts[1] == "billing": return FamilyRoute.plan
    case "settings" where parts.count == 2 && ["accounts", "profile"].contains(parts[1]): return FamilyRoute.myself
    case "projects" where parts.count == 3 && parts[2] == "docs":
      return asked("pageId").isEmpty ? FamilyRoute.notes : FamilyRoute.note(asked("pageId"))
    case "projects" where parts.count == 3 && parts[2] == "board": return FamilyRoute.lists
    case "knowledge-base": return FamilyRoute.notes
    case "agents": return FamilyRoute.helpers
    case "calendar": return FamilyRoute.calendar
    default: return nil
    }
  }
}
