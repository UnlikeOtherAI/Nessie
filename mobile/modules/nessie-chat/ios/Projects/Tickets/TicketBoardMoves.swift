import Foundation

/// A step a ticket or an epic takes within its column.
enum TicketStep {
  case top, up, down, bottom
}

/// One write that puts a ticket somewhere on its board.
struct TicketBoardMove {
  let path: String
  let body: [String: Any]

  private static func taskPath(_ id: String) -> String { "/api/v1/tasks/" + ClientsLink.segment(id) }

  /// Into another column, last in it.
  static func column(_ taskID: String, to columnID: String) -> TicketBoardMove {
    TicketBoardMove(path: taskPath(taskID) + "/move", body: ["columnId": columnID])
  }

  private static func target<Element>(_ step: TicketStep, from index: Int, in list: [Element]) -> Int? {
    switch step {
    case .top: return index > 0 ? 0 : nil
    case .up: return index > 0 ? index - 1 : nil
    case .down: return index < list.count - 1 ? index + 1 : nil
    case .bottom: return index < list.count - 1 ? list.count - 1 : nil
    }
  }

  /// A ticket in no epic: its place is counted in the whole column, hidden cards included.
  static func ticket(
    _ task: ChatValue, step: TicketStep, items: [TicketBoardItem], model: TicketBoardModel
  ) -> TicketBoardMove? {
    guard let index = items.firstIndex(where: { $0.id == task.id }),
          let next = target(step, from: index, in: items) else { return nil }
    let column = TicketBoardModel.column(of: task)
    let others = model.tasks.filter {
      !TicketBoardModel.isArchived($0) && TicketBoardModel.column(of: $0) == column && $0.id != task.id
    }
    let neighbour = Set(items[next].taskIDs)
    let found = next < index
      ? others.firstIndex { neighbour.contains($0.id) }
      : others.lastIndex { neighbour.contains($0.id) }.map { $0 + 1 }
    guard let position = found else { return nil }
    return TicketBoardMove(path: taskPath(task.id) + "/move", body: ["columnId": column, "position": position])
  }

  /// An epic among the rows of one column.
  static func epic(
    _ epicID: String, step: TicketStep, columnID: String, items: [TicketBoardItem]
  ) -> TicketBoardMove? {
    guard let index = items.firstIndex(where: { $0.id == epicID }),
          let next = target(step, from: index, in: items) else { return nil }
    let others = items.map(\.id).filter { $0 != epicID }
    let before: Any = next < others.count ? others[next] : NSNull()
    return TicketBoardMove(
      path: taskPath(epicID) + "/epic-column-order", body: ["columnId": columnID, "beforeTaskId": before])
  }

  /// A ticket among its epic's tickets.
  static func child(_ task: ChatValue, step: TicketStep, group: TicketEpicGroup) -> TicketBoardMove? {
    guard let index = group.children.firstIndex(where: { $0.id == task.id }),
          let next = target(step, from: index, in: group.children) else { return nil }
    let others = group.children.map(\.id).filter { $0 != task.id }
    return child(task.id, under: group.id, before: next < others.count ? others[next] : nil)
  }

  static func child(_ id: String, under epicID: String, before siblingID: String?) -> TicketBoardMove {
    let before: Any = siblingID.map { $0 as Any } ?? NSNull()
    return TicketBoardMove(path: taskPath(id) + "/group", body: ["parentTaskId": epicID, "beforeTaskId": before])
  }
}
