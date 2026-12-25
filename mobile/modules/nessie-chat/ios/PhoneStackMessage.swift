/// One message from the app core, in the order things happened (`mobile/src/lib/native-stack.ts`).
struct StackMessage: Decodable {
  let t: String
  let owner, generation, section, selected, current, creationLabel, endpoint: String?
  let revision: Int?
  let own, clearCached, clientsSplit: Bool?
  let items: [StackSection]?
  let creation: [StackCreation]?
  let model: MenuColumn?
  let bar: StackBar?
  let history: StackHistory?
  /// The whole history of one tab (`PhoneStackCore.swift`).
  let tab: String?
  let answered: Int?
  let entries: [StackEntry]?
  let live: [String]?
}

/// One open screen as the app core names it (`mobile/src/core/navigation/stack-publisher.ts`).
struct StackEntry: Decodable, Equatable {
  /// `home`, `menu`, `page`, `floor` or `missing`.
  let kind: String
  /// Names one visit. The same address opened twice has two keys.
  let key: String
  let address: String
  /// The session of a page, or the publisher of a menu's rows.
  let owner: String?
  /// What a screen this build does not draw says instead.
  let title, message: String?
  let bar: StackBar?
}
