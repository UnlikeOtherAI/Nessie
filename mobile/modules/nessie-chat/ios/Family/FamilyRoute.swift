import Foundation

/// One Nessie Family screen the app draws natively. Raw values match `NATIVE_FAMILY_SECTIONS`
/// in `packages/screen-bar/src/family.ts` and `window.__nessieNativeShell.nativeFamily`.
/// Every other family address stays the page's own screen, pushed in the same stack.
enum FamilySection: String, CaseIterable {
  case chats
  case lists
  case list
  case calendar

  static var nativeSections: [String] { allCases.map(\.rawValue) }
}

/// A family address the app draws natively: which screen owns it, and its parsed parts.
struct FamilyRoute: Equatable {
  let section: FamilySection
  let path: String
  let parts: [String]
  /// The day a new calendar entry was asked for (`/family/calendar?new=YYYY-MM-DD`).
  let newEntryDay: String?

  init?(path: String) {
    guard path.hasPrefix("/"), !ChatPath.pathname(path).contains("//"), !path.contains("#"),
      !path.contains("\\"), !path.contains(where: { $0.isNewline })
    else { return nil }
    let parts = ChatPath.parts(path)
    guard parts.first == "family", let section = Self.section(of: parts) else { return nil }
    let query = URLComponents(string: path)?.queryItems ?? []
    var day: String?
    if !query.isEmpty {
      // A query the screen does not read keeps the address on the page, which does.
      guard section == .calendar, query.count == 1, query[0].name == "new",
        let value = query[0].value, FamilyDay.date(of: value) != nil
      else { return nil }
      day = value
    }
    self.section = section
    self.path = path
    self.parts = parts
    newEntryDay = day
  }

  func value(_ index: Int) -> String {
    guard parts.indices.contains(index) else { return "" }
    return parts[index].removingPercentEncoding ?? parts[index]
  }

  var defaultTitle: String {
    switch section {
    case .chats: return familyText("chat.title")
    case .lists, .list: return familyText("lists.title")
    case .calendar: return familyText("calendar.title")
    }
  }

  static let chats = "/family/chat"
  static let newChat = "/family/chat/new"
  static let lists = "/family/lists"
  static let calendar = "/family/calendar"

  static func list(_ boardID: String) -> String { lists + "/" + ClientsLink.segment(boardID) }

  /// One conversation is the page's own screen; the stack pushes it like any other.
  static func conversation(_ channelID: String) -> String { chats + "/" + ClientsLink.segment(channelID) }

  private static func section(of parts: [String]) -> FamilySection? {
    switch parts.count {
    case 2:
      switch parts[1] {
      case "chat": return .chats
      case "lists": return .lists
      case "calendar": return .calendar
      default: return nil
      }
    case 3:
      return parts[1] == "lists" ? .list : nil
    default:
      return nil
    }
  }
}
