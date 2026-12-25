import Foundation

/// One Nessie Family screen. Raw values match `NATIVE_FAMILY_SECTIONS`
/// in `packages/screen-bar/src/family.ts`.
enum FamilySection: String {
  case home
  case chats
  case newChat
  case chat
  case lists
  case list
  case calendar
  case notes
  case helpers
  case safe
  case parents
  case people
  case child
  case plan
  case me
  case help
  case setup
}

/// A family address: which screen owns it, and its parsed parts.
struct FamilyRoute: Equatable {
  let section: FamilySection
  let path: String
  let parts: [String]
  let query: [URLQueryItem]

  init?(path: String) {
    guard path.hasPrefix("/"), !ChatPath.pathname(path).contains("//"), !path.contains("#"),
      !path.contains("\\"), !path.contains(where: { $0.isNewline })
    else { return nil }
    let parts = ChatPath.parts(path)
    guard parts.first == "family", let section = Self.section(of: parts) else { return nil }
    let query = URLComponents(string: path)?.queryItems ?? []
    // The same rules as `nativeFamilyQueryAllowed` in `family.ts`.
    let repeated = Set(query.map(\.name)).count != query.count
    guard query.allSatisfy({ Self.reads($0, in: section) }), !repeated || section == .newChat else { return nil }
    self.section = section
    self.path = path
    self.parts = parts
    self.query = query
  }

  /// A decoded segment of the address; empty past its end.
  func value(_ index: Int) -> String {
    guard parts.indices.contains(index) else { return "" }
    return parts[index].removingPercentEncoding ?? parts[index]
  }

  func queryValue(_ name: String) -> String? { query.first { $0.name == name }?.value }
  func queryValues(_ name: String) -> [String] { query.filter { $0.name == name }.compactMap(\.value) }

  /// The day a new calendar entry was asked for (`/family/calendar?new=YYYY-MM-DD`).
  var newEntryDay: String? { section == .calendar ? queryValue("new") : nil }

  var defaultTitle: String {
    switch section {
    case .home: return familyHomeText("shell.sections.home")
    case .chats, .chat: return familyText("chat.title")
    case .newChat: return familyText("chat.new.title")
    case .lists, .list: return familyText("lists.title")
    case .calendar: return familyText("calendar.title")
    case .notes: return familyHomeText("shell.sections.notes")
    case .helpers: return familyHomeText("shell.sections.helpers")
    case .safe: return familyHomeText("shell.sections.safe")
    case .parents, .people, .child, .plan: return familyHomeText("shell.sections.parents")
    case .me: return familyHomeText("shell.sections.me")
    case .help: return familyHomeText("shell.sections.help")
    case .setup: return familyHomeText("shell.sections.setup")
    }
  }

  static let home = "/family"
  static let chats = "/family/chat"
  static let newChat = "/family/chat/new"
  static let lists = "/family/lists"
  static let calendar = "/family/calendar"
  static let notes = "/family/notes"
  static let helpers = "/family/helpers"
  static let safe = "/family/safe"
  static let parents = "/family/parents"
  static let people = "/family/parents/people"
  static let plan = "/family/parents/plan"
  static let me = "/family/me"
  static let help = "/family/help"
  static let setup = "/family/setup"

  static func list(_ boardID: String) -> String { lists + "/" + ClientsLink.segment(boardID) }
  static func conversation(_ channelID: String) -> String { chats + "/" + ClientsLink.segment(channelID) }
  static func note(_ pageID: String) -> String { notes + "/" + ClientsLink.segment(pageID) }
  static func child(_ userID: String) -> String { parents + "/children/" + ClientsLink.segment(userID) }

  private static func reads(_ item: URLQueryItem, in section: FamilySection) -> Bool {
    let value = item.value ?? ""
    switch section {
    case .calendar: return item.name == "new" && FamilyDay.date(of: value) != nil
    case .newChat: return ["person", "helper"].contains(item.name) && !value.isEmpty
    case .chat: return ["message", "messageId", "incomingCall"].contains(item.name) && UUID(uuidString: value) != nil
    case .child, .helpers, .safe: return item.name == "tab" && !value.isEmpty
    default: return false
    }
  }

  private static func section(of parts: [String]) -> FamilySection? {
    let rest = Array(parts.dropFirst())
    switch rest.first {
    case nil: return .home
    case "chat": return chatSection(rest)
    case "lists": return rest.count == 1 ? .lists : rest.count == 2 ? .list : nil
    case "calendar": return rest.count == 1 ? .calendar : nil
    case "notes": return rest.count <= 2 ? .notes : nil
    case "helpers": return rest.count == 1 ? .helpers : nil
    case "safe": return rest.count == 1 ? .safe : nil
    case "parents": return parentsSection(rest)
    case "me": return rest.count == 1 ? .me : nil
    case "help": return rest.count == 1 ? .help : nil
    case "setup": return rest.count <= 2 ? .setup : nil
    default: return nil
    }
  }

  private static func chatSection(_ rest: [String]) -> FamilySection? {
    if rest.count == 1 { return .chats }
    if rest[1] == "new" { return rest.count == 2 ? .newChat : nil }
    if rest.count == 2 { return .chat }
    return rest.count == 6 && rest[2] == "threads" && rest[4] == "replies" ? .chat : nil
  }

  private static func parentsSection(_ rest: [String]) -> FamilySection? {
    if rest.count == 1 { return .parents }
    if rest.count == 2 { return rest[1] == "people" ? .people : rest[1] == "plan" ? .plan : nil }
    guard rest[1] == "children" else { return nil }
    if rest.count == 3 { return .child }
    if rest.count == 4 { return rest[3] == "memories" ? .child : nil }
    return rest.count == 5 && rest[3] == "chats" ? .child : nil
  }
}
