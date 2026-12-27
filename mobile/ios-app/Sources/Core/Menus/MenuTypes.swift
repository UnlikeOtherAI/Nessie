import Foundation

/// Wire models matching `MenuColumn` / `MenuEntry` in `NessieChat/Catalogue.generated.swift`.
public struct MenuAccessoryModel: Codable, Hashable, Sendable {
  public var icon: String?
  public let label: String
  public var text: String?
  public var warning: Bool?
}

public struct MenuActionModel: Codable, Hashable, Sendable {
  public let id: String
  public let label: String
  public var icon: String?
  public var danger: Bool?
  public let disabled: Bool
  public var items: [MenuActionModel]?
}

public struct MenuCommandModel: Codable, Hashable, Sendable {
  public let id: String
  public let label: String
  public let role: String
  public var icon: String?
  public var danger: Bool?
  public let disabled: Bool
  public var items: [MenuActionModel]?
}

public struct MenuMoveModel: Codable, Hashable, Sendable {
  public let label: String
  public let target: String
}

public struct MenuReorderModel: Codable, Hashable, Sendable {
  public let label: String
  public let position: String
  public let actions: [MenuMoveModel]
}

public struct MenuEntryModel: Codable, Hashable, Sendable {
  public let id: String
  public let kind: String
  public let depth: Int
  public let title: String
  public var hint: String?
  public var count: String?
  public var countLabel: String?
  public var unread: String?
  public var unreadLabel: String?
  public var badge: String?
  public var badgeLabel: String?
  public var icon: String?
  public var mark: String?
  public var face: String?
  public var tone: String?
  public var color: String?
  public var avatar: String?
  public var glyph: String?
  public var expanded: Bool?
  public var selected: Bool?
  public var ancestor: Bool?
  public var emphasized: Bool?
  public var starred: Bool?
  public var presence: String?
  public var accessories: [MenuAccessoryModel]?
  public var commands: [MenuCommandModel]
  public var context: [MenuActionModel]?
  public var reorder: MenuReorderModel?
  public var reorderGroup: String?
}

public struct MenuColumnModel: Codable, Hashable, Sendable {
  public let id: String
  public let label: String
  public let entries: [MenuEntryModel]
}

public struct DrawnMenu: Equatable, Sendable {
  public let root: MenuSlot
  public let revision: Int
  public let model: MenuColumnModel
}

public struct MenuRefusal: Equatable, Sendable {
  public let title: String
  public let body: String
  public let address: String?
}

public enum MenuWire {
  public static let retryCommand = "retry"
  public static let moveUp = "move:up"
  public static let moveDown = "move:down"

  public static func openCommand(_ address: String) -> String { "open:" + address }
  public static func foldCommand(_ id: String) -> String { "fold:" + id }
  public static func actCommand(_ payload: String) -> String { "act:" + payload }

  public static func row(
    id: String,
    title: String,
    address: String,
    depth: Int = 0,
    icon: String? = nil,
    mark: String? = nil,
    hint: String? = nil,
    count: (value: Int, label: String)? = nil,
    badge: (value: Int, label: String)? = nil,
    face: String? = nil,
    tone: String? = nil,
    color: String? = nil,
    accessories: [MenuAccessoryModel]? = nil,
    extraCommands: [MenuCommandModel] = [],
    context: [MenuActionModel]? = nil,
    selected: Bool? = nil
  ) -> MenuEntryModel {
    let select = MenuCommandModel(id: openCommand(address), label: title, role: "select", disabled: false)
    return MenuEntryModel(
      id: id,
      kind: "row",
      depth: depth,
      title: title,
      hint: hint?.isEmpty == true ? nil : hint,
      count: (count?.value ?? 0) > 0 ? String(count?.value ?? 0) : nil,
      countLabel: (count?.value ?? 0) > 0 ? count?.label : nil,
      badge: (badge?.value ?? 0) > 0 ? String(badge?.value ?? 0) : nil,
      badgeLabel: (badge?.value ?? 0) > 0 ? badge?.label : nil,
      icon: icon,
      mark: mark,
      face: face,
      tone: tone,
      color: color,
      selected: selected,
      accessories: accessories?.isEmpty == true ? nil : accessories,
      commands: [select] + extraCommands,
      context: context?.isEmpty == true ? nil : context
    )
  }

  public static func heading(id: String, title: String, depth: Int = 0) -> MenuEntryModel {
    MenuEntryModel(id: id, kind: "heading", depth: depth, title: title, commands: [])
  }

  public static func fold(
    id: String,
    title: String,
    rows: [MenuEntryModel],
    expanded: Bool,
    expandLabel: String,
    collapseLabel: String,
    kind: String = "group",
    depth: Int = 0,
    count: (value: Int, label: String)? = nil,
    badge: (value: Int, label: String)? = nil,
    extraCommands: [MenuCommandModel] = []
  ) -> [MenuEntryModel] {
    let toggle = MenuCommandModel(
      id: foldCommand(id),
      label: expanded ? collapseLabel : expandLabel,
      role: "disclosure",
      disabled: false
    )
    let header = MenuEntryModel(
      id: id,
      kind: kind,
      depth: depth,
      title: title,
      count: (count?.value ?? 0) > 0 ? String(count?.value ?? 0) : nil,
      countLabel: (count?.value ?? 0) > 0 ? count?.label : nil,
      badge: (badge?.value ?? 0) > 0 ? String(badge?.value ?? 0) : nil,
      badgeLabel: (badge?.value ?? 0) > 0 ? badge?.label : nil,
      expanded: expanded,
      commands: [toggle] + extraCommands
    )
    return expanded ? [header] + rows : [header]
  }

  public static func markCurrent(_ entries: [MenuEntryModel], current: String?) -> [MenuEntryModel] {
    guard let current, !current.isEmpty else { return entries }
    return entries.map { entry in
      var copy = entry
      if entry.commands.first(where: { $0.role == "select" })?.id == openCommand(current) {
        copy.selected = true
      }
      return copy
    }
  }
}
