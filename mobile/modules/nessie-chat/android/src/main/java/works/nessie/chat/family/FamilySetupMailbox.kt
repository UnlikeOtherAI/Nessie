package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Another mailbox, the person's own: the web's mailbox form (`MailboxConnectionForm`), which the work
 * app's accounts draw too. The server finds the mail servers from the address and password; when it
 * cannot, the form asks for one server, then the one leg still missing, then every setting by hand.
 */
@Composable
internal fun FamilySetupMailbox(session: PageSession, close: () -> Unit, connected: (JSONObject) -> Unit) {
    var busy by remember { mutableStateOf(false) }
    NessieSheet(
        title = session.famHouse("setup.email.other.name"), isPresented = true,
        onClose = { if (!busy) close() }, size = NessieSheetSize.Large,
    ) {
        MailboxConnectForm(session, connected = connected, onBusy = { busy = it })
    }
}
