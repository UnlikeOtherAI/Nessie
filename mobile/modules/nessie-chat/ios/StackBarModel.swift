import Foundation

/// A web screen's bar as the shell resolved it for the system navigation bar: the
/// shared screen-bar descriptor with its symbols chosen and its overflow decided
/// (`mobile/src/lib/native-stack.ts`).
struct StackBar: Codable, Equatable {
  struct Entry: Codable, Equatable {
    let kind: String
    let id: String
    let label: String?
    let symbol: String?
    let checked: Bool?
    let disabled: Bool?
    let detail: String?
  }

  struct Item: Codable, Equatable {
    let id: String
    let kind: String
    let label: String
    let symbol: String?
    let primary: Bool
    let disabled: Bool
    let selected: Bool
    let checked: Bool
    let danger: Bool
    let badge: Int
    let entries: [Entry]
  }

  let title: String
  let subtitle: String?
  let leading: String?
  let leadingLabel: String?
  let items: [Item]
  let overflow: [Item]
}

/// A tab's header is the app's own: the team, the recent channels, the alerts, Focus and the account are
/// the same on every tab (`TabHeader.swift`). A page adds only what is its own.
extension StackBar {
  static let sharedItems: Set<String> = ["recents", "alerts", "focus", "account"]

  /// What this tab adds to the shared header.
  var own: [Item] { (items + overflow).filter { !Self.sharedItems.contains($0.id) } }
}
