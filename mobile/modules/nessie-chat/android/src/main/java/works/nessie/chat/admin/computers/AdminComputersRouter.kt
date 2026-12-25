package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key

/** Every Computers address of native Admin: the list, one computer, its sessions and one session. */
@Composable
internal fun AdminComputersRouter(session: AdminSession) {
    // Each address is its own screen: what one computer read is never drawn under another's name.
    key(session.route.path) {
        when (val section = session.route.section) {
            AdminSection.PersonalComputers -> AdminComputerList(session)
            is AdminSection.Computer -> AdminComputerDetail(session, section.id)
            AdminSection.ComputerSessions -> AdminComputerSessionsPage(session)
            is AdminSection.ComputerSession ->
                ComputerSessionViewer(session.page, section.executorId, section.sessionId)
            else -> AdminComputerList(session)
        }
    }
}
