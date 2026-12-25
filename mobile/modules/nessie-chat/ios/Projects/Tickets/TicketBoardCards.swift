import NessieUI
import SwiftUI

/// What a board's rows need beside the tickets themselves: the agents' work on them and what the
/// reader may do to them.
struct TicketBoardRows {
  let model: TicketBoardModel
  let ticketWork: ChatValue
  let canWrite: Bool
  let managedSourceID: String
  /// The project's custom fields and the people they may name, for what a card shows.
  let fields: [ChatValue]
  let people: [ChatValue]
  /// A person or a type is picked, so an epic may hold tickets the board does not show.
  let filtered: Bool
  /// `lines` draws one line per ticket.
  let compact: Bool
  let open: (String) -> Void
  let move: (TicketBoardMove) -> Void
  let addToEpic: (String) -> Void

  /// Whose agent works the ticket and where it stands, or why its rule starts nothing.
  private func workLine(_ task: ChatValue) -> String {
    var lines: [String] = []
    if let card = ticketWork["cards"].items.first(where: { $0["taskId"].text == task.id }) {
      lines.append(TicketWorkWords.cardLabel(card))
    }
    if let card = ticketWork["delegatedCards"].items.first(where: { $0["taskId"].text == task.id }) {
      lines.append(
        TicketWorkWords.delegatedName(card["owner"]) + " · " + TicketWorkWords.status(card["status"].text))
    }
    let inactive = ticketWork["inactiveAssignments"].items.first { $0["taskId"].text == task.id }
    for rule in inactive?["rules"].items ?? [] {
      lines.append(rule["name"].text + " · " + TicketWorkWords.inactiveRuleLabel(rule))
    }
    return lines.joined(separator: " · ")
  }

  /// The key the connected board knows the ticket by.
  private func upstream(_ task: ChatValue) -> String {
    let link = task["externalLink"]
    let key = link["externalKey"].text
    return key.isEmpty ? "" : ticketsProvider(link["provider"].text) + " " + key
  }

  private func subtitle(_ task: ChatValue) -> String {
    if compact {
      return projectsDetails(task["key"].text, upstream(task), TicketCardFacts.evals(task), workLine(task))
    }
    let named = task["assigneeName"].text
    let person = named.isEmpty ? TicketRemotePerson(task: task)?.name ?? "" : named
    let points = task["storyPoints"].count
    let state = task["liveVerificationState"].text
    let counts = TicketCardFacts.counts(task)
    let facts = projectsDetails(
      task["key"].text, upstream(task), person, projectsTypeName(task["type"]),
      points > 0 ? String(points) : "", TicketDay.label(task["dueDate"].text),
      state.isEmpty ? "" : projectsText("verification.states." + state), projectsWaitingFor(task),
      counts[0], counts[1], TicketCardFacts.evals(task), workLine(task))
    return [TicketCardFacts.excerpt(task), TicketCardFacts.chips(task, fields: fields, people: people), facts]
      .filter { !$0.isEmpty }.joined(separator: "\n")
  }

  /// One ticket, with the places it can be moved to behind a long press.
  func row<Steps: View>(_ task: ChatValue, title: String? = nil, @ViewBuilder steps: () -> Steps) -> some View {
    let priority = task["priority"].text
    let text = subtitle(task)
    let movable = canWrite && task["viewerCanEdit"] != .flag(false) && !TicketBoardModel.isArchived(task)
    let order = steps()
    return NessieListRow(
      title ?? projectsTicketTitle(task),
      subtitle: text.isEmpty ? nil : text,
      leading: projectsTicketMark(task["type"]),
      accessory: priority.isEmpty
        ? .chevron : .pill(projectsPriorityLabel(priority), tone: projectsStatusTone(priority)),
      isEmphasized: priority == "urgent" || priority == "high",
      subtitleLines: compact ? 2 : 8
    ) { open(task.id) }
    .contextMenu {
      if movable {
        order
        columnButtons(task)
      }
    }
  }

  /// A connected source's states the ticket cannot take stay listed, switched off, under the reason.
  @ViewBuilder private func columnButtons(_ task: ChatValue) -> some View {
    let allowed = Set(model.targets(for: task, managedSourceID: managedSourceID).map(\.id))
    let others = model.columns.filter { $0.id != TicketBoardModel.column(of: task) }
    Section(others.allSatisfy { allowed.contains($0.id) } ? "" : ticketsText("linearBoards.moveHelp")) {
      ForEach(others, id: \.id) { column in
        Button(projectsColumnName(column)) { move(.column(task.id, to: column.id)) }
          .disabled(!allowed.contains(column.id))
      }
    }
  }

  @ViewBuilder private func stepButtons(_ make: @escaping (TicketStep) -> TicketBoardMove?) -> some View {
    let steps: [(TicketStep, String)] = [
      (.top, "boardMove.top"), (.up, "boardMove.up"), (.down, "boardMove.down"), (.bottom, "boardMove.bottom")
    ]
    ForEach(steps, id: \.1) { step, key in
      if let change = make(step) {
        Button(projectsText(key)) { move(change) }
      }
    }
  }

  /// One column's rows, each epic in its own group under its name and progress.
  @ViewBuilder func column(_ columnID: String) -> some View {
    let items = model.items(in: columnID)
    if items.isEmpty {
      NessieSection { NessieListRow(projectsText("board.noCardsForAssignee"), leading: .icon(.inbox)) }
    } else {
      ForEach(TicketBoardRun.of(items)) { run in
        switch run {
        case .tickets(_, let tasks):
          NessieSection {
            ForEach(tasks, id: \.id) { task in
              row(task) { stepButtons { TicketBoardMove.ticket(task, step: $0, items: items, model: model) } }
            }
          }
        case .epic(let group):
          NessieSection(epicTitle(group), footer: epicNote(group)) {
            if let card = group.card {
              row(card) { stepButtons { TicketBoardMove.epic(group.id, step: $0, columnID: columnID, items: items) } }
            }
            ForEach(group.children, id: \.id) { task in
              row(task) { stepButtons { TicketBoardMove.child(task, step: $0, group: group) } }
            }
          }
        }
      }
    }
  }

  func epicNote(_ group: TicketEpicGroup) -> String? {
    model.hiddenNote(group, shown: group.children.count, filtered: filtered)
  }

  func epicTitle(_ group: TicketEpicGroup) -> String {
    let total = group.progress["total"].count
    return total > 0 ? group.title + " · " + String(group.progress["done"].count) + "/" + String(total) : group.title
  }
}

/// Tickets in no epic share a section; each epic has its own.
enum TicketBoardRun: Identifiable {
  case tickets(String, [ChatValue])
  case epic(TicketEpicGroup)

  var id: String {
    switch self {
    case .tickets(let id, _): return "tickets:" + id
    case .epic(let group): return "epic:" + group.id
    }
  }

  static func of(_ items: [TicketBoardItem]) -> [TicketBoardRun] {
    var runs: [TicketBoardRun] = []
    for item in items {
      switch item {
      case .epic(let group): runs.append(.epic(group))
      case .ticket(let task):
        if case .tickets(let id, let tasks) = runs.last {
          runs[runs.count - 1] = .tickets(id, tasks + [task])
        } else {
          runs.append(.tickets(task.id, [task]))
        }
      }
    }
    return runs
  }
}

/// The List view: the whole board as one list, each epic's tickets folded under it.
struct TicketBoardList: View {
  let rows: TicketBoardRows
  let showArchived: Bool

  /// Every epic starts open; these are the ones folded away.
  @State private var folded: Set<String> = []

  private var items: [TicketBoardItem] { rows.model.list(showArchived: showArchived) }
  private var groups: [String] {
    items.compactMap { item in
      if case .epic(let group) = item { return group.id }
      return nil
    }
  }

  var body: some View {
    if items.isEmpty {
      NessieEmptyState(ticketsText("boardList.empty"), icon: .checklist)
    } else {
      if !groups.isEmpty {
        let allFolded = groups.allSatisfy(folded.contains)
        NessieLink(projectsText(allFolded ? "boardList.expandAll" : "boardList.collapseAll")) {
          folded = allFolded ? [] : Set(groups)
        }
        .nessiePageMargin()
      }
      ForEach(TicketBoardRun.of(items)) { run in
        switch run {
        case .tickets(_, let tasks):
          NessieSection { ForEach(tasks, id: \.id) { task in row(task) } }
        case .epic(let group):
          NessieDisclosure(rows.epicTitle(group), isExpanded: expanded(group.id)) {
            NessieSection(footer: rows.epicNote(group)) {
              if let card = group.card { row(card) }
              ForEach(group.children, id: \.id) { task in row(task) }
              if rows.canWrite {
                NessieListRow(
                  ticketsText("boardList.addToEpic", ["title": group.title]),
                  leading: .icon(.plus, tone: .accent)
                ) { rows.addToEpic(group.id) }
              }
            }
          }
        }
      }
    }
  }

  private func expanded(_ id: String) -> Binding<Bool> {
    Binding(
      get: { !folded.contains(id) },
      set: { open in
        if open { folded.remove(id) } else { folded.insert(id) }
      })
  }

  /// A list row says which column the ticket stands in.
  private func row(_ task: ChatValue) -> some View {
    let column = rows.model.columns.first { $0.id == TicketBoardModel.column(of: task) }
    let name = column.map(projectsColumnName) ?? ticketsText("boardView.archivedColumn")
    return rows.row(task, title: projectsTicketTitle(task) + " · " + name) { EmptyView() }
  }
}
