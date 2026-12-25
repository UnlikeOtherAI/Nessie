import NessieUI
import OSLog
import SwiftUI

/// A ticket opened by its id alone, as the web opens one over a conversation: the board's own sheet,
/// in the ticket's project when it has one. `/comms/tasks/<id>` shows it for a ticket no client has.
struct TicketByID: View {
  let api: ChatAPI
  let taskID: String
  let navigate: (String) -> Void

  @State private var task: ChatValue?
  @State private var failed = false
  @State private var open = false
  @State private var attempt = 0

  var body: some View {
    Group {
      if let task {
        NessieListRow(projectsTicketTitle(task), accessory: .chevron) { open = true }
      } else if failed {
        NessieErrorState(ticketsText("boardView.ticketLoadFailed"), layout: .inline) {
          failed = false
          attempt += 1
        }
      } else {
        NessieSpinner()
      }
    }
    .task(id: attempt) { await read() }
    .sheet(isPresented: $open, onDismiss: { attempt += 1 }) {
      ProjectTicketSheet(
        api: api, projectID: task?["projectId"].text ?? "", board: nil, taskID: taskID, canWrite: true,
        onOpenTicket: { id, _ in
          open = false
          navigate("/comms/tasks/" + ClientsLink.segment(id))
        },
        onOpenRoute: navigate
      ) { open = false }
    }
  }

  /// The sheet opens with the first read; a later read only brings the row up to date.
  @MainActor private func read() async {
    do {
      let fresh = try await api.get("/api/v1/tasks/" + ClientsLink.segment(taskID), forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      let first = task == nil
      task = fresh
      if first { open = true }
    } catch {
      guard api.isActive, !(error is CancellationError) else { return }
      ProjectWriter.log.notice("A ticket was not read: \(error.localizedDescription, privacy: .public)")
      if projectsAccessLost(error) { task = nil }
      failed = task == nil
    }
  }
}
