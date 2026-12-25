import NessieUI
import OSLog
import SwiftUI

/// The mark on a column a ticket trigger starts work from, as the web draws it under the column's
/// name. Only people who can change the board ask for it.
struct TicketColumnStarts: View {
  let pickups: [ChatValue]

  private static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "projects")

  /// What agents are doing on the board and which columns start work; a board that cannot say is
  /// left unmarked.
  static func read(_ api: ChatAPI, projectID: String, boardID: String) async -> ChatValue {
    do {
      let path = "/api/v1/tasks/projects/" + ClientsLink.segment(projectID)
        + "/boards/" + ClientsLink.segment(boardID) + "/ticket-work"
      return try await api.get(path, forceNetwork: true)
    } catch {
      log.notice("The board's agent work was not read: \(error.localizedDescription, privacy: .public)")
      return .null
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      ForEach(pickups, id: \.self) { pickup in
        HStack(spacing: NessieSpace.s8) {
          NessieIcon(pickup["inactive"].yes ? .close : .zap, size: .sm,
                     role: pickup["inactive"].yes ? .dangerText : .infoText)
          Text(line(pickup)).nessieText(.footnote, .inkMuted).fixedSize(horizontal: false, vertical: true)
        }
      }
    }
    .padding(.horizontal, NessieSpace.s32)
  }

  private func line(_ pickup: ChatValue) -> String {
    guard pickup["inactive"].yes else {
      return ticketsText("triggers.ticket.workUi.columnStarts", ["agents": pickup["agentName"].text])
    }
    let name = pickup["triggerName"].text.isEmpty ? pickup["agentName"].text : pickup["triggerName"].text
    return name + " · " + TicketWorkWords.inactiveRuleLabel(pickup)
  }
}
