import Foundation

public struct CoreLayout: Equatable, Sendable {
  public let besideList: Bool
  public let clientsColumn: Bool

  public init(besideList: Bool, clientsColumn: Bool = false) {
    self.besideList = besideList
    self.clientsColumn = clientsColumn
  }

  public func besideIn(tab: String) -> Bool {
    besideList || (clientsColumn && tab == "comms")
  }

  public func layoutFor(tab: String) -> CoreLayout {
    besideIn(tab: tab) == besideList ? self : CoreLayout(besideList: true, clientsColumn: clientsColumn)
  }
}

public enum PresenterKind: String, Codable, Equatable, Sendable {
  case chat
  case page
  case menu
  case sheet
}

public enum OpenIntent: Equatable, Sendable {
  case push
  case replace
  case tab
  case sheet
}

public struct TabDef: Codable, Equatable, Hashable, Sendable, Identifiable {
  public var id: String { key }
  public let key: String
  public let title: String
  public let path: String
  public let sfSymbol: String
  public let isSearch: Bool

  public init(key: String, title: String, path: String, sfSymbol: String, isSearch: Bool = false) {
    self.key = key
    self.title = title
    self.path = path
    self.sfSymbol = sfSymbol
    self.isSearch = isSearch
  }
}

public struct ResolvedAddress: Equatable, Sendable {
  public let address: String
  public let presenter: PresenterKind
  public let missing: Bool
}

public struct NavEntry: Equatable, Sendable {
  public let key: String
  public let tab: String
  public let address: String
  public let presenter: PresenterKind
  public let missing: Bool

  public func replacing(resolved: ResolvedAddress) -> NavEntry {
    NavEntry(key: key, tab: tab, address: resolved.address, presenter: resolved.presenter, missing: resolved.missing)
  }

  public func markedMissing() -> NavEntry {
    NavEntry(key: key, tab: tab, address: address, presenter: presenter, missing: true)
  }
}

public struct NavState: Equatable, Sendable {
  public var generation: String
  public var layout: CoreLayout
  public var tabs: [TabDef]
  public var selected: String
  public var stacks: [String: [NavEntry]]
  public var sheet: NavEntry?
  public var nextKey: Int

  public static func empty(layout: CoreLayout) -> NavState {
    NavState(generation: "", layout: layout, tabs: [], selected: "", stacks: [:], sheet: nil, nextKey: 1)
  }

  public func stack(for tab: String? = nil) -> [NavEntry] {
    stacks[tab ?? selected] ?? []
  }

  public var top: NavEntry? { stack().last }
  public var activeVisit: NavEntry? { sheet ?? top }
}

public struct NavSnapshot: Codable, Equatable, Sendable {
  public let version: Int
  public let selected: String
  public let stacks: [String: [String]]
}

public struct NavigationScope: Codable, Equatable, Sendable {
  public let userId: String
  public let organizationId: String
  public let teamId: String
}

public struct SavedNavigation: Codable, Equatable, Sendable {
  public let scope: NavigationScope
  public let snapshot: NavSnapshot
  public let recent: [String]?
}

public enum NavAction: Sendable {
  case reset(generation: String, tabs: [TabDef], snapshot: NavSnapshot?)
  case tabs([TabDef])
  case layout(CoreLayout)
  case open(address: String, intent: OpenIntent)
  case link(address: String)
  case back
  case popped(key: String)
  case closeSheet(key: String)
  case missing(key: String)
  case select(tab: String)
  case revisit(address: String)
}

public struct ShortcutProject: Equatable, Sendable, Identifiable {
  public let id: String
  public let name: String
  public let archivedAt: String?
  public let avatarAttachmentId: String?
  public let avatarEmoji: String?
}

public struct NavigationFacts: Equatable, Sendable {
  public var projects: [ShortcutProject]?
  public var keepsSafe: Bool?
  public var managesPeople: Bool?
}

public enum MenuSlot: String, CaseIterable, Hashable, Sendable {
  case comms = "/comms"
  case dev = "/dev"
  case admin = "/admin"
  case settings = "/settings"

  public var id: String {
    switch self {
    case .comms: return "clients"
    case .dev: return "dev"
    case .admin: return "admin"
    case .settings: return "settings"
    }
  }

  public static func of(_ path: String) -> MenuSlot? {
    MenuSlot(rawValue: path)
  }
}

public struct StackBarPayload: Encodable, Equatable {
  public let title: String
  public let leading: String
  public let teamLabel: String
  public let accountLabel: String
}

public struct StackEntryPayload: Encodable, Equatable {
  public let kind: String
  public let key: String
  public let address: String
  public let owner: String?
  public let title: String?
  public let message: String?
  public let bar: StackBarPayload?
}

public struct StackSectionPayload: Encodable, Equatable {
  public let key: String
  public let title: String
  public let symbol: String
  public let badge: Int
}

public struct StackCreationPayload: Encodable, Equatable {
  public let id: String
  public let label: String
  public let symbol: String
}

public struct HistoryPlacePayload: Encodable, Equatable {
  public let id: String
  public let title: String
}

public struct HistoryChromePayload: Encodable, Equatable {
  public let canBack: Bool
  public let canForward: Bool
  public let back: String
  public let forward: String
  public let recent: String
  public let noRecent: String
  public let help: String
  public let places: [HistoryPlacePayload]
}

public struct CreationOffers: Equatable, Sendable {
  public var project = false
  public var agent = false
  public var ticket = false
}

public struct ShellNotice: Equatable, Identifiable {
  public let id = UUID()
  public let title: String
  public let body: String
  public let actionLabel: String?
  public let onAction: (() -> Void)?

  public static func == (lhs: ShellNotice, rhs: ShellNotice) -> Bool {
    lhs.id == rhs.id
  }
}

public struct NativeStackTop: Equatable, Sendable {
  public let kind: String
  public let depth: Int
  public let bar: Bool

  public static let idle = NativeStackTop(kind: "none", depth: 0, bar: false)
  public var isList: Bool { kind == "home" || kind == "menu" }
}
