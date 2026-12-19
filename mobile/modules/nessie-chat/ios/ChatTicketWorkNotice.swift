import NessieUI
import SwiftUI

/// What a ticket's work thread says about writing in it, in the words the web uses
/// (`WorkThreadReadOnlyNotice`). It stands where the message box would when the viewer may not write there,
/// and above it when a message would wake nobody. A room member may have no access to the ticket.
struct ChatTicketWorkNotice: View {
  let gate: ChatTicketWorkGate
  let navigate: (String) -> Void

  private var sentence: String? {
    switch gate.notice {
    case .readOnly:
      L("Only people who can edit this ticket’s board can write in its work thread.")
    case .workEnded:
      L("This ticket’s work has ended, so a message here wakes nobody. Move the ticket into a start-work column to start it again.")
    case .notFollowed:
      L("This ticket’s trigger does not read messages in its work thread, so a message here wakes nobody. Comment on the ticket instead.")
    case .triggerDisabled:
      L("This ticket’s trigger is off, so a message here wakes nobody.")
    case .configInvalid:
      L("This ticket’s trigger no longer matches its board, so a message here wakes nobody.")
    case nil:
      nil
    }
  }

  var body: some View {
    if let sentence {
      NessieNotice(sentence) {
        if gate.viewerCanPost && !gate.taskTitle.isEmpty {
          NessieButton(String(format: L("Open %@"), gate.taskTitle), variant: .plain) {
            navigate(gate.ticketPath)
          }
        }
      }
    }
  }
}
