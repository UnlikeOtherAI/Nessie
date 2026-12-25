import NessieUI
import SwiftUI

/// Every Computers address of native Admin: the list, one computer, its sessions and one session.
struct AdminComputersRouter: View {
  let session: AdminSession

  var body: some View {
    // Each address is its own screen: what one computer read is never drawn under another's name.
    screen.id(session.route.path)
  }

  @ViewBuilder private var screen: some View {
    switch session.route.section {
    case .personalComputers:
      AdminComputerList(session: session, personal: true)
    case .computer(let id):
      AdminComputerDetail(session: session, computerID: id)
    case .computerSessions:
      AdminComputerSessionsPage(session: session)
    case .computerSession(let executorID, let sessionID):
      AdminComputerSessionPage(session: session, executorID: executorID, sessionID: sessionID)
    default:
      AdminComputerList(session: session, personal: false)
    }
  }
}
