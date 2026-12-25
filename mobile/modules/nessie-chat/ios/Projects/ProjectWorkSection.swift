import NessieUI
import SwiftUI

/// The overview's work card, as the web derives it: what is overdue, urgent, failed or waiting for
/// approval, then the reader's own open tickets, else what nobody has picked up, else all open work.
struct ProjectWorkSection: View {
  let projectID: String
  let userID: String
  let tasks: [ChatValue]
  let navigate: (String) -> Void

  private static let rowCap = 8

  private var board: String { ProjectsRoute.project(projectID, tab: "board") }

  private var open: [ChatValue] {
    tasks.filter { $0["archivedAt"].text.isEmpty && !["done", "cancelled"].contains($0["status"].text) }
  }

  /// Which list is shown, and its title and empty words.
  private var queue: (title: String, empty: String, tasks: [ChatValue]) {
    let mine = open.filter { $0["assigneeUserId"].text == userID }
    if !userID.isEmpty, !mine.isEmpty { return ("yourWork", "nothingAssigned", mine) }
    let unclaimed = open.filter { $0["status"].text == "inbox" }
    if !unclaimed.isEmpty { return ("toDo", "nothingWaiting", unclaimed) }
    return ("openWork", "nothingOpen", open)
  }

  private var exceptions: [(key: String, value: Int)] {
    [
      ("overdue", open.filter(overdue).count),
      ("urgent", open.filter { $0["priority"].text == "urgent" }.count),
      ("failed", open.filter { $0["status"].text == "failed" }.count),
      ("awaitingApproval", open.filter { $0["status"].text == "awaiting_approval" }.count)
    ].filter { $0.1 > 0 }.map { (key: $0.0, value: $0.1) }
  }

  var body: some View {
    let shown = queue
    let newest = shown.tasks.sorted { left, right in
      let first = chatDate(left["updatedAt"].text) ?? .distantPast
      let second = chatDate(right["updatedAt"].text) ?? .distantPast
      return first == second ? left["title"].text < right["title"].text : first > second
    }
    let rows = Array(newest.prefix(Self.rowCap))
    let more = shown.tasks.count - rows.count

    NessieSection(
      projectsDetails(projectsText("projectWork." + shown.title), String(shown.tasks.count)),
      footer: more > 0 ? projectsCount("projectWork.moreTickets", more) : nil
    ) {
      ForEach(exceptions, id: \.key) { item in
        NessieListRow(
          projectsText("projectWork." + item.key), meta: String(item.value), accessory: .chevron
        ) { navigate(board) }
      }
      if rows.isEmpty {
        NessieListRow(
          projectsText("projectWork.openBoard"), subtitle: projectsText("projectWork." + shown.empty),
          accessory: .chevron
        ) { navigate(board) }
      }
      ForEach(rows, id: \.id) { task in
        NessieListRow(
          task["title"].text.isEmpty ? projectsText("projectWork.untitled") : task["title"].text,
          subtitle: projectsDetails(projectsStatusLabel(task["status"].text), when(task)),
          accessory: .chevron
        ) { navigate(board + "?task=" + ClientsLink.segment(task.id)) }
      }
    }
  }

  private func overdue(_ task: ChatValue) -> Bool {
    chatDate(task["dueDate"].text).map { $0 < Date() } ?? false
  }

  /// The due date, or, for a ticket with none, how long ago it last changed.
  private func when(_ task: ChatValue) -> String {
    if let due = chatDate(task["dueDate"].text) {
      let day = due.formatted(.dateTime.day().month(.abbreviated))
      return overdue(task) ? projectsText("projectWork.due", ["date": day]) : day
    }
    guard let updated = chatDate(task["updatedAt"].text) else { return "" }
    let hours = Int(max(0, Date().timeIntervalSince(updated)) / 3600)
    if hours < 1 { return projectsText("navigation.meta.ageNow") }
    if hours < 24 { return projectsCount("navigation.meta.ageHours", hours) }
    let days = hours / 24
    if days < 7 { return projectsCount("navigation.meta.ageDays", days) }
    if days < 364 { return projectsCount("navigation.meta.ageWeeks", days / 7) }
    return projectsCount("navigation.meta.ageYears", days / 365)
  }
}
