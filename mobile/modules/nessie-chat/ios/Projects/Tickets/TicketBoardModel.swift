import Foundation

/// The choices a person makes about a board rather than in it, as the address holds them: how its
/// tickets are drawn, whose and which kind are shown, and whether archived ones are. The web's
/// `useBoardChrome`, with the same parameter names and values.
struct TicketBoardAddress: Equatable {
  static let views = ["cards", "lines", "list"]

  var board = ""
  var task = ""
  var view = "cards"
  var assignee = "all"
  var type = "all"
  var archived = false

  var filterEmptyKey: String {
    if type != "all" && assignee != "all" { return "board.noCardsForFilters" }
    if type == "none" { return "board.noUntypedCards" }
    if type != "all" { return "boardTypeFilter.noCards" }
    return assignee == "unassigned" ? "board.noUnassignedCards" : "board.noCardsForAssignee"
  }

  init(query: [String: String]) {
    board = query["board"] ?? ""
    task = query["task"] ?? ""
    let asked = query["view"] ?? ""
    view = Self.views.contains(asked) ? asked : "cards"
    let who = query["assignee"] ?? ""
    let named = ["me", "unassigned"].contains(who) || who.hasPrefix("user:") || who.hasPrefix("remote:")
    assignee = named ? who : "all"
    let kind = query["type"] ?? ""
    type = kind == "none" || UUID(uuidString: kind) != nil ? kind : "all"
    archived = query["archived"] == "shown"
  }

  /// The address of the project's board with these choices; a default is left out.
  func path(projectID: String) -> String {
    var items: [URLQueryItem] = []
    if !board.isEmpty { items.append(URLQueryItem(name: "board", value: board)) }
    if view != "cards" { items.append(URLQueryItem(name: "view", value: view)) }
    if assignee != "all" { items.append(URLQueryItem(name: "assignee", value: assignee)) }
    if type != "all" { items.append(URLQueryItem(name: "type", value: type)) }
    if archived { items.append(URLQueryItem(name: "archived", value: "shown")) }
    if !task.isEmpty { items.append(URLQueryItem(name: "task", value: task)) }
    var components = URLComponents()
    components.queryItems = items.isEmpty ? nil : items
    let base = ProjectsRoute.project(projectID, tab: "board")
    return components.percentEncodedQuery.map { base + "?" + $0 } ?? base
  }
}

/// A person a connected board names who is nobody here.
struct TicketRemotePerson: Hashable {
  let value: String
  let name: String

  init?(task: ChatValue) {
    let link = task["externalLink"]
    let display = link["remoteAssigneeDisplay"].text
    guard !display.isEmpty else { return nil }
    let external = link["remoteAssigneeExternalId"].text
    value = "remote:" + link["provider"].text + ":" + (external.isEmpty ? display : external)
    name = display
  }
}

/// An epic with the tickets drawn under it. `card` is the epic's own card when it is one of them.
struct TicketEpicGroup {
  let id: String
  let title: String
  let progress: ChatValue
  let card: ChatValue?
  let children: [ChatValue]
}

/// One row of a column or of the list: a ticket, or an epic and its tickets.
enum TicketBoardItem: Identifiable {
  case ticket(ChatValue)
  case epic(TicketEpicGroup)

  var id: String {
    switch self {
    case .ticket(let task): return task.id
    case .epic(let group): return group.id
    }
  }

  /// The tickets of the column this item holds, the epic's own card first.
  var taskIDs: [String] {
    switch self {
    case .ticket(let task): return [task.id]
    case .epic(let group): return (group.card.map { [$0.id] } ?? []) + group.children.map(\.id)
    }
  }
}

/// A board read as the page draws it (`board-list-tree.ts` and `kanban-groups.ts` on the web).
struct TicketBoardModel {
  let columns: [ChatValue]
  /// Every ticket of the read, in the board's own order.
  let tasks: [ChatValue]
  let epics: [ChatValue]
  /// The tickets the filters and the search leave.
  let visible: [ChatValue]

  static func restoreStatus(_ status: String) -> String? {
    switch status {
    case "failed": return "in_progress"
    case "cancelled": return "inbox"
    default: return nil
    }
  }

  static func isArchived(_ task: ChatValue) -> Bool {
    !task["archivedAt"].text.isEmpty || restoreStatus(task["status"].text) != nil
  }

  static func column(of task: ChatValue) -> String {
    let resolved = task["columnId"].text
    return resolved.isEmpty ? task["boardPlacement"]["columnId"].text : resolved
  }

  static func matches(_ task: ChatValue, address: TicketBoardAddress, userID: String, typeIDs: [String]) -> Bool {
    let who = address.assignee
    switch who {
    case "all": break
    case "me": if task["assigneeUserId"].text != userID { return false }
    case "unassigned":
      let held = !task["assigneeUserId"].text.isEmpty || !task["assigneeAgentId"].text.isEmpty
      if held || TicketRemotePerson(task: task) != nil { return false }
    default:
      if who.hasPrefix("user:") {
        if task["assigneeUserId"].text != String(who.dropFirst(5)) { return false }
      } else if TicketRemotePerson(task: task)?.value != who {
        return false
      }
    }
    // A type that is not this board's shows the whole board rather than an empty one.
    if address.type == "none" { return task["type"] == .null }
    if address.type != "all", typeIDs.isEmpty || typeIDs.contains(address.type) {
      return task["type"].id == address.type
    }
    return true
  }

  /// What an epic's group says when the filters hide some of its tickets (web `epicGroupCountSummary`):
  /// never a progress of 0/1 over nothing without saying why.
  func hiddenNote(_ group: TicketEpicGroup, shown: Int, filtered: Bool) -> String? {
    let across = visible.filter { $0["parentTaskId"].text == group.id }.count
    let hidden = group.progress["total"].count - across
    guard filtered, hidden > 0 else { return nil }
    let note = projectsCount("ticketGrouping.hiddenByFilter", hidden)
    return shown == 0 ? note : projectsDetails(projectsCount("ticketGrouping.matchingTicketCount", shown), note)
  }

  private func isEpic(_ task: ChatValue) -> Bool { task["type"]["role"].text == "epic" }

  private func summary(_ id: String) -> ChatValue? { epics.first { $0.id == id } }

  /// The epic a drawn ticket sits under, when the read could name it.
  private func parent(of task: ChatValue, drawn: [ChatValue]) -> String? {
    let parent = task["parentTaskId"].text
    guard !parent.isEmpty, !isEpic(task) else { return nil }
    return summary(parent) != nil || drawn.contains { $0.id == parent && isEpic($0) } ? parent : nil
  }

  private static func ordered(_ left: ChatValue, _ right: ChatValue) -> Bool {
    let first = ticketsNumber(left["parentPosition"]) ?? .infinity
    let second = ticketsNumber(right["parentPosition"]) ?? .infinity
    return first == second ? left.id < right.id : first < second
  }

  private func group(_ id: String, card: ChatValue?, children: [ChatValue]) -> TicketBoardItem {
    let known = summary(id) ?? .null
    let title = card.map(projectsTicketTitle) ?? known["title"].text
    return .epic(TicketEpicGroup(
      id: id, title: title.isEmpty ? projectsText("task.untitled") : title, progress: known["progress"],
      card: card, children: children.sorted(by: Self.ordered)))
  }

  /// One column's rows. An epic is drawn in each column that holds its tickets, and sits where the
  /// first of them does.
  func items(in columnID: String) -> [TicketBoardItem] {
    let drawn = visible.filter { !Self.isArchived($0) }
    let here = drawn.filter { Self.column(of: $0) == columnID }
    var rank: [String: Int] = [:]
    for (index, task) in here.enumerated() { rank[task.id] = index }
    var rows: [(rank: Int, item: TicketBoardItem)] = []
    var seen: Set<String> = []
    for task in here {
      let epicID = parent(of: task, drawn: drawn) ?? (isEpic(task) ? task.id : nil)
      guard let epicID else {
        rows.append((rank[task.id] ?? Int.max, .ticket(task)))
        continue
      }
      guard seen.insert(epicID).inserted else { continue }
      let children = here.filter { parent(of: $0, drawn: drawn) == epicID }
      let card = here.first { $0.id == epicID }
      let anchor = children.compactMap { rank[$0.id] }.min() ?? rank[epicID] ?? Int.max
      // An epic whose tickets are all elsewhere is drawn with them, not here.
      let elsewhere = children.isEmpty && drawn.contains { parent(of: $0, drawn: drawn) == epicID }
      if !elsewhere { rows.append((anchor, group(epicID, card: card, children: children))) }
    }
    return rows.sorted { $0.rank < $1.rank }.map(\.item)
  }

  /// Cancelled, failed and archived tickets, for the Archived column.
  var archived: [ChatValue] { visible.filter(Self.isArchived) }

  /// The whole board as one list in column order, each epic's tickets under it.
  func list(showArchived: Bool) -> [TicketBoardItem] {
    let drawn = visible.filter { showArchived || !Self.isArchived($0) }
    var position: [String: Int] = [:]
    for (index, column) in columns.enumerated() { position[column.id] = index }
    func sortKey(_ archived: Bool, _ column: String, _ index: Int) -> (Int, Int, Int) {
      (archived ? 1 : 0, position[column] ?? Int.max, index)
    }
    var rows: [(key: (Int, Int, Int), item: TicketBoardItem)] = []
    var holding: [String] = []
    for (index, task) in drawn.enumerated() {
      if let epicID = parent(of: task, drawn: drawn) {
        if !holding.contains(epicID) { holding.append(epicID) }
        continue
      }
      let key = sortKey(Self.isArchived(task), Self.column(of: task), index)
      let children = drawn.filter { parent(of: $0, drawn: drawn) == task.id }
      rows.append((key, children.isEmpty ? .ticket(task) : group(task.id, card: task, children: children)))
    }
    // An epic that is not a row of its own but holds drawn tickets is drawn for them.
    for (offset, epicID) in holding.enumerated() where !drawn.contains(where: { $0.id == epicID }) {
      let known = summary(epicID) ?? .null
      let children = drawn.filter { parent(of: $0, drawn: drawn) == epicID }
      rows.append((
        sortKey(Self.isArchived(known), known["columnId"].text, drawn.count + offset),
        group(epicID, card: nil, children: children)))
    }
    return rows.sorted { $0.key < $1.key }.map(\.item)
  }

  func targets(for task: ChatValue, managedSourceID: String) -> [ChatValue] {
    ticketsTargets(columns, for: task, managedSourceID: managedSourceID)
  }
}

/// The columns a ticket may be moved to. A board a connected source manages takes only the states of the
/// ticket's own workflow (`managedColumnTargetState`).
func ticketsTargets(_ columns: [ChatValue], for task: ChatValue, managedSourceID: String) -> [ChatValue] {
  guard !managedSourceID.isEmpty else { return columns }
  let link = task["externalLink"]
  guard link["sourceId"].text == managedSourceID else { return [] }
  let states = link["validStateIds"].items.map(\.text)
  return columns.filter { column in
    !column["sourceStateRetired"].yes && column["stateBindings"].items.filter {
      $0["sourceId"].text == managedSourceID && states.contains($0["externalStateId"].text)
    }.count == 1
  }
}
